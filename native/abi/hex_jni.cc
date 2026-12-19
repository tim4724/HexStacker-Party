// The JNI half of the Android shell. Also compiled without a Filament SDK
// (CI's compile check), so it includes nothing of it.
//
// Only what the bench app needs; com.hexstacker.tv.Hex does not exist yet.
#include <android/native_window_jni.h>
#include <jni.h>

#include <cstring>
#include <string>

#include "hex.h"
#include "host.h"

// render/bench.cc
extern "C" {
uint32_t hex_bench(double nowMs, int32_t players, int32_t level, int32_t freezeTick);
const char* hex_bench_drain();
int32_t hex_bench_asset(const uint8_t* png, uint32_t length);
void hex_bench_text(int32_t id, uint32_t width, uint32_t height, int32_t baseline, const uint8_t* rgba);
const char* hex_bench_perf();
}

namespace {

jint surface(JNIEnv* env, jclass, jobject surface, jint width, jint height, jfloat scale,
             jfloat left, jfloat top, jfloat right, jfloat bottom) {
  ANativeWindow* window = surface ? ANativeWindow_fromSurface(env, surface) : nullptr;
  if (surface && !window) return 0;
  const jint ok = hex_surface(window, uint32_t(width), uint32_t(height), scale, left, top, right, bottom);
  if (window) ANativeWindow_release(window);   // fromSurface acquired it, hex_surface holds its own
  return ok;
}

const uint8_t* direct(JNIEnv* env, jobject buffer) { return static_cast<const uint8_t*>(env->GetDirectBufferAddress(buffer)); }

jbyteArray bytes(JNIEnv* env, const char* text) {
  const jsize length = jsize(std::strlen(text));
  jbyteArray out = env->NewByteArray(length);
  if (out) env->SetByteArrayRegion(out, 0, length, reinterpret_cast<const jbyte*>(text));
  return out;
}

void cacheDir(JNIEnv* env, jclass, jbyteArray utf8) {
  std::string dir(size_t(env->GetArrayLength(utf8)), '\0');
  env->GetByteArrayRegion(utf8, 0, jsize(dir.size()), reinterpret_cast<jbyte*>(dir.data()));
  hex::host::setCacheDir(std::move(dir));
}

jint bench(JNIEnv*, jclass, jdouble nowMs, jint players, jint level) { return jint(hex_bench(nowMs, players, level, -1)); }
jbyteArray benchDrain(JNIEnv* env, jclass) { return bytes(env, hex_bench_drain()); }
jbyteArray benchPerf(JNIEnv* env, jclass) { return bytes(env, hex_bench_perf()); }
jint benchAsset(JNIEnv* env, jclass, jobject png) {
  return hex_bench_asset(direct(env, png), uint32_t(env->GetDirectBufferCapacity(png)));
}
void benchText(JNIEnv* env, jclass, jint id, jint width, jint height, jint baseline, jobject rgba) {
  hex_bench_text(id, uint32_t(width), uint32_t(height), baseline, direct(env, rgba));
}

const JNINativeMethod METHODS[] = {
    {"surface", "(Landroid/view/Surface;IIFFFFF)I", reinterpret_cast<void*>(surface)},
    {"cacheDir", "([B)V", reinterpret_cast<void*>(cacheDir)},
    {"bench", "(DII)I", reinterpret_cast<void*>(bench)},
    {"benchDrain", "()[B", reinterpret_cast<void*>(benchDrain)},
    {"benchPerf", "()[B", reinterpret_cast<void*>(benchPerf)},
    {"benchAsset", "(Ljava/nio/ByteBuffer;)I", reinterpret_cast<void*>(benchAsset)},
    {"benchText", "(IIIILjava/nio/ByteBuffer;)V", reinterpret_cast<void*>(benchText)},
};

}  // namespace

extern "C" JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  JNIEnv* env = nullptr;
  if (vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) return JNI_ERR;
  jclass hex = env->FindClass("com/hexstacker/tv/Hex");
  if (!hex || env->RegisterNatives(hex, METHODS, sizeof METHODS / sizeof *METHODS) != JNI_OK) return JNI_ERR;
  return JNI_VERSION_1_6;
}
