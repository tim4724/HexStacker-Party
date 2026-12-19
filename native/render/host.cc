#include "host.h"

#include <filament/Camera.h>
#include <filament/Engine.h>
#include <filament/IndexBuffer.h>
#include <filament/Material.h>
#include <filament/MaterialInstance.h>
#include <filament/RenderableManager.h>
#include <filament/Renderer.h>
#include <filament/Scene.h>
#include <filament/SwapChain.h>
#include <filament/Texture.h>
#include <filament/TextureSampler.h>
#include <filament/VertexBuffer.h>
#include <filament/View.h>
#include <filament/Viewport.h>
#include <utils/EntityManager.h>

#include <cstdlib>
#include <cstring>
#include <memory>

#if defined(__ANDROID__)
#include <backend/platforms/PlatformEGLAndroid.h>
#include <dirent.h>
#include <sys/stat.h>
#include <unistd.h>
#include <utils/Log.h>

#include <atomic>
#include <cstdio>
#include <vector>
#endif

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunused-function"
#define STB_IMAGE_IMPLEMENTATION
#define STB_IMAGE_STATIC
#define STBI_ONLY_PNG
#include "stb_image.h"
#pragma clang diagnostic pop

#include "hex/theme.h"

namespace hex::host {
namespace {

using namespace filament;

const uint8_t SPRITE[] = {
#include "sprite.filamat.inc"
};

constexpr int RING = 3;   // never write a buffer a queued frame may still read
constexpr size_t MAX_QUADS = BATCH_QUADS[DYNAMIC];   // the indices cover the largest batch
constexpr float background(int shift) { return float(theme::BG_PRIMARY >> shift & 0xFF) / 255.f; }

struct Buffers {
  VertexBuffer* ring[RING];
  int next = 0;
  bool shown = false;
  utils::Entity entity;
};

// A material instance and the texture it samples.
struct Sheet {
  MaterialInstance* instance;
  Texture* texture = nullptr;
};

struct Host {
  std::unique_ptr<backend::Platform> platform;   // outlives the engine
  Engine* engine;
  SwapChain* swapChain;
  Renderer* renderer;
  filament::Scene* scene;
  View* view;
  utils::Entity camera;
  Material* material;
  IndexBuffer* indices;
  Sheet atlas, text;
  const AtlasPage* page = nullptr;
  uint32_t timedFrame = 0;       // the last one gpuMs() reported
  Buffers batches[BATCHES];
};

bool samplesText(int batch) { return batch == STATIC_TEXT || batch == OVERLAY_TEXT; }

Host* host = nullptr;
Surface current{};
uint32_t revision = 0;
std::string cacheDir;

uint32_t fnv1a32(const uint8_t* bytes, size_t length) {
  uint32_t h = 2166136261u;
  for (size_t i = 0; i < length; i++) h = (h ^ bytes[i]) * 16777619u;
  return h;
}

#if defined(__ANDROID__)
// THE LINKED GL PROGRAMS OUTLIVE THE PROCESS. A GL driver links every program
// from source on every launch. Filament's GL backend hands each program it links
// to the platform's blob cache (glGetProgramBinary) and asks there before
// compiling one (glProgramBinary). A blob the driver refuses (a driver update, a
// torn file) fails Filament's link check and the program compiles from source as
// it always did, and its insert replaces the refused one.
//
// One file per key, named by its hash and carrying the key itself: a hash
// collision reads as a miss. Written beside and renamed over, per thread, since
// the compile pool inserts concurrently. BOUNDED twice: the directory goes with
// the code cache on every app update, and inserts stop at kGlProgramBytes,
// counted from what it already holds.
constexpr size_t kGlProgramBytes = 32u << 20;

uint64_t fnv1a64(const uint8_t* bytes, size_t length) {
  uint64_t h = 14695981039346656037u;
  for (size_t i = 0; i < length; i++) h = (h ^ bytes[i]) * 1099511628211u;
  return h;
}

std::string glProgramFile(std::string const& dir, const void* key, size_t keySize) {
  uint64_t const h = fnv1a64(static_cast<const uint8_t*>(key), keySize);
  char name[24];
  std::snprintf(name, sizeof name, "/%016llx", (unsigned long long)h);
  return dir + name;
}

void persistGlPrograms(backend::Platform& platform, std::string const& dir) {
  ::mkdir(dir.c_str(), 0700);
  // What the store already holds, and the leftovers of a process killed
  // mid-write, which nothing would ever read.
  auto held = std::make_shared<std::atomic<size_t>>(0);
  size_t programs = 0;
  if (DIR* d = ::opendir(dir.c_str())) {
    while (const dirent* e = ::readdir(d)) {
      if (e->d_name[0] == '.') continue;
      std::string const path = dir + "/" + e->d_name;
      struct stat st;
      if (std::strchr(e->d_name, '.')) {
        ::unlink(path.c_str());
      } else if (::stat(path.c_str(), &st) == 0) {
        *held += (size_t)st.st_size;
        programs++;
      }
    }
    ::closedir(d);
  }
  utils::slog.i << "hex: gl program store holds " << (unsigned)programs << " programs, "
                << (unsigned)held->load() << " bytes" << utils::io::endl;
  platform.setBlobFunc(
      [dir, held](const void* key, size_t keySize, const void* value, size_t size) {
        size_t const bytes = sizeof(uint32_t) + keySize + size;
        if (held->fetch_add(bytes) + bytes > kGlProgramBytes) return;
        std::string const file = glProgramFile(dir, key, keySize);
        std::string const tmp = file + ".tmp" + std::to_string(::gettid());
        FILE* f = std::fopen(tmp.c_str(), "wb");
        if (!f) return;
        uint32_t const ks = (uint32_t)keySize;
        bool const wrote = std::fwrite(&ks, sizeof ks, 1, f) == 1
            && std::fwrite(key, 1, keySize, f) == keySize
            && std::fwrite(value, 1, size, f) == size;
        if (std::fclose(f) == 0 && wrote) {
          std::rename(tmp.c_str(), file.c_str());
        } else {
          std::remove(tmp.c_str());
        }
      },
      // The value's size whenever the key matches, as the contract asks; its
      // bytes only when they fit (Filament asks again with room).
      [dir](const void* key, size_t keySize, void* value, size_t size) -> size_t {
        FILE* f = std::fopen(glProgramFile(dir, key, keySize).c_str(), "rb");
        if (!f) return 0;
        size_t stored = 0;
        uint32_t ks = 0;
        std::vector<unsigned char> k(keySize);
        if (std::fread(&ks, sizeof ks, 1, f) == 1 && ks == keySize
            && std::fread(k.data(), 1, keySize, f) == keySize
            && std::memcmp(k.data(), key, keySize) == 0) {
          long const at = std::ftell(f);
          std::fseek(f, 0, SEEK_END);
          long const end = std::ftell(f);
          std::fseek(f, at, SEEK_SET);
          stored = end > at ? (size_t)(end - at) : 0;
          if (stored && stored <= size && std::fread(value, 1, stored, f) != stored) stored = 0;
        }
        std::fclose(f);
        return stored;
      });
}
#endif

// Frees a malloc'd buffer when the driver has consumed it.
void freeBuffer(void* buffer, size_t, void*) { std::free(buffer); }

void setTexture(Sheet& sheet, uint32_t width, uint32_t height) {
  Texture* previous = sheet.texture;
  sheet.texture = Texture::Builder().width(width).height(height).levels(1)
      .sampler(Texture::Sampler::SAMPLER_2D).format(Texture::InternalFormat::RGBA8).build(*host->engine);
  sheet.instance->setParameter("atlas", sheet.texture, TextureSampler(TextureSampler::MagFilter::LINEAR));
  if (previous) host->engine->destroy(previous);
}

// Takes `pixels`, which must come from malloc.
void upload(Texture* texture, uint32_t x, uint32_t y, uint32_t width, uint32_t height, void* pixels) {
  texture->setImage(*host->engine, 0, x, y, width, height,
      Texture::PixelBufferDescriptor(pixels, size_t(width) * height * 4,
          Texture::Format::RGBA, Texture::Type::UBYTE, freeBuffer));
}

}  // namespace

bool attach(void* window, const Surface& surface) {
  std::unique_ptr<backend::Platform> platform;
  Engine::Builder builder;
#if defined(__APPLE__)
  builder.backend(backend::Backend::METAL);
#else
  builder.backend(backend::Backend::OPENGL);
#endif
  // That metric costs a fence per frame and a thread waiting on it.
  builder.feature("engine.frame_info.disable_gpu_complete_metric", true);
#if defined(__ANDROID__)
  if (!cacheDir.empty()) {
    // The platform Filament would make itself, with the program store.
    platform = std::make_unique<backend::PlatformEGLAndroid>();
    persistGlPrograms(*platform, cacheDir + "/gl-programs");
    builder.platform(platform.get());
  }
#endif
  Engine* engine = builder.build();
  if (!engine) return false;

  host = new Host;
  Host& h = *host;
  h.platform = std::move(platform);
  h.engine = engine;
  // A pass that batches anything makes an instancing UBO per frame, a waiting
  // buffer create on PowerVR GL.
  engine->setAutomaticInstancingEnabled(false);
  h.swapChain = engine->createSwapChain(window);
  h.renderer = engine->createRenderer();
  h.renderer->setClearOptions({.clearColor = {background(16), background(8), background(0), 1.f}, .clear = true});
  h.scene = engine->createScene();
  h.view = engine->createView();
  h.camera = utils::EntityManager::get().create();
  h.view->setScene(h.scene);
  h.view->setCamera(engine->createCamera(h.camera));
  h.view->setPostProcessingEnabled(false);
  h.view->setShadowingEnabled(false);
  h.view->setFrustumCullingEnabled(false);

  h.material = Material::Builder().package(SPRITE, sizeof SPRITE).build(*engine);
  h.atlas.instance = h.material->createInstance();
  h.text.instance = h.material->createInstance();

  constexpr size_t indexBytes = MAX_QUADS * 6 * sizeof(uint16_t);
  auto* index = static_cast<uint16_t*>(std::malloc(indexBytes));
  for (size_t i = 0, at = 0; i < MAX_QUADS; i++)
    for (int corner : {0, 1, 2, 0, 2, 3}) index[at++] = uint16_t(i * 4 + corner);
  h.indices = IndexBuffer::Builder().indexCount(MAX_QUADS * 6).bufferType(IndexBuffer::IndexType::USHORT).build(*engine);
  h.indices->setBuffer(*engine, IndexBuffer::BufferDescriptor(index, indexBytes, freeBuffer));

  for (int i = 0; i < BATCHES; i++) {
    Buffers& b = h.batches[i];
    for (auto& vertices : b.ring)
      vertices = VertexBuffer::Builder().vertexCount(uint32_t(BATCH_QUADS[i] * 4)).bufferCount(1)
          .attribute(VertexAttribute::POSITION, 0, VertexBuffer::AttributeType::FLOAT2, offsetof(Vertex, x), sizeof(Vertex))
          .attribute(VertexAttribute::UV0, 0, VertexBuffer::AttributeType::USHORT2, offsetof(Vertex, u), sizeof(Vertex))
          .normalized(VertexAttribute::UV0)
          .attribute(VertexAttribute::COLOR, 0, VertexBuffer::AttributeType::UBYTE4, offsetof(Vertex, c), sizeof(Vertex))
          .normalized(VertexAttribute::COLOR)
          .build(*engine);
    b.entity = utils::EntityManager::get().create();
    RenderableManager::Builder(1).boundingBox({{0, 0, 0}, {1, 1, 1}})
        .culling(false).castShadows(false).receiveShadows(false)
        .material(0, samplesText(i) ? h.text.instance : h.atlas.instance)
        .geometry(0, RenderableManager::PrimitiveType::TRIANGLES, b.ring[0], h.indices, 0, 6)
        .blendOrder(0, uint16_t(i)).globalBlendOrderEnabled(0, true)
        .build(*engine, b.entity);
  }
  resize(surface);
  return true;
}

void detach() {
  if (!host) return;
  Engine* engine = host->engine;
  for (Buffers& b : host->batches) {
    engine->destroy(b.entity);
    utils::EntityManager::get().destroy(b.entity);
    for (auto* vertices : b.ring) engine->destroy(vertices);
  }
  engine->destroy(host->indices);
  for (Sheet* sheet : {&host->atlas, &host->text}) {
    engine->destroy(sheet->instance);
    if (sheet->texture) engine->destroy(sheet->texture);
  }
  engine->destroy(host->material);
  engine->destroyCameraComponent(host->camera);
  utils::EntityManager::get().destroy(host->camera);
  engine->destroy(host->view);
  engine->destroy(host->scene);
  engine->destroy(host->renderer);
  engine->destroy(host->swapChain);
  Engine::destroy(&engine);
  delete host;
  host = nullptr;
}

bool attached() { return host != nullptr; }

void resize(const Surface& surface) {
  current = surface;
  revision++;
  host->view->setViewport({0, 0, uint32_t(surface.widthPx), uint32_t(surface.heightPx)});
}

void setCacheDir(std::string dir) { cacheDir = std::move(dir); }
uint32_t surfaceRevision() { return revision; }
const Surface& surface() { return current; }

bool loadAtlas(const uint8_t* png, uint32_t length) {
  if (!host) return false;
  const uint32_t hash = fnv1a32(png, length);
  for (const AtlasPage& page : ATLAS_PAGES) {
    if (page.fnv1a != hash) continue;
    int width, height, channels;
    uint8_t* pixels = stbi_load_from_memory(png, int(length), &width, &height, &channels, 4);
    if (!pixels) return false;
    for (size_t i = 0, end = size_t(width) * height * 4; i < end; i += 4)
      for (int c = 0; c < 3; c++) pixels[i + c] = uint8_t((pixels[i + c] * pixels[i + 3] + 127) / 255);
    setTexture(host->atlas, uint32_t(width), uint32_t(height));
    upload(host->atlas.texture, 0, 0, uint32_t(width), uint32_t(height), pixels);
    host->page = &page;
    return true;
  }
  return false;
}

const AtlasPage* atlas() { return host ? host->page : nullptr; }

void createText(uint32_t width, uint32_t height) {
  if (host) setTexture(host->text, width, height);
}

void uploadText(uint32_t x, uint32_t y, uint32_t width, uint32_t height, const uint8_t* rgbaPremultiplied) {
  if (!hasText()) return;
  const size_t bytes = size_t(width) * height * 4;
  void* copy = std::malloc(bytes);
  std::memcpy(copy, rgbaPremultiplied, bytes);
  upload(host->text.texture, x, y, width, height, copy);
}

bool hasText() { return host && host->text.texture; }

void setBatch(int batch, const Quads& quads) {
  if (!host) return;
  Buffers& b = host->batches[batch];
  const bool textured = (samplesText(batch) ? host->text : host->atlas).texture;
  const size_t count = textured ? std::min(quads.count(), BATCH_QUADS[batch]) : 0;
  if (count) {
    const size_t bytes = count * 4 * sizeof(Vertex);
    void* copy = std::malloc(bytes);
    std::memcpy(copy, quads.v.data(), bytes);
    VertexBuffer* vertices = b.ring[b.next = (b.next + 1) % RING];
    vertices->setBufferAt(*host->engine, 0, VertexBuffer::BufferDescriptor(copy, bytes, freeBuffer));
    auto& manager = host->engine->getRenderableManager();
    manager.setGeometryAt(manager.getInstance(b.entity), 0, RenderableManager::PrimitiveType::TRIANGLES,
        vertices, host->indices, 0, count * 6);
  }
  if (bool(count) == b.shown) return;
  b.shown = !b.shown;
  if (b.shown) host->scene->addEntity(b.entity);
  else host->scene->remove(b.entity);
}

bool present() {
  if (!host) return false;
  const bool accepted = host->renderer->beginFrame(host->swapChain);
#if !defined(__EMSCRIPTEN__)
  // A browser paces the page itself, and its fences signal so late that
  // Filament would drop frames on an idle GPU.
  if (!accepted) return false;
#endif
  host->renderer->render(host->view);
  host->renderer->endFrame();
#if defined(__EMSCRIPTEN__)
  (void)accepted;
  host->engine->execute();   // no driver thread
#endif
  return true;
}

double gpuMs() {
  if (!host) return -1;
  for (const Renderer::FrameInfo& frame : host->renderer->getFrameInfoHistory(4)) {
    if (frame.frameId <= host->timedFrame) break;
    if (frame.gpuFrameDuration <= 0) continue;   // pending, or not measured here
    host->timedFrame = frame.frameId;
    return double(frame.gpuFrameDuration) / 1e6;
  }
  return -1;
}

}  // namespace hex::host
