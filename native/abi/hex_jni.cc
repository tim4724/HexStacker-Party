// The twelve entry points of hex.h on com.hexstacker.tv.Hex. Text crosses as a
// ByteArray, never as a jstring, whose UTF-8 is not UTF-8. Also compiled without a
// Filament SDK (CI's compile check), so it includes nothing of it.
#include <android/native_window_jni.h>
#include <jni.h>

#include <cstring>
#include <string>

#include "hex.h"

namespace {

std::string text(JNIEnv* env, jbyteArray bytes) {
  std::string out(size_t(env->GetArrayLength(bytes)), '\0');
  env->GetByteArrayRegion(bytes, 0, jsize(out.size()), reinterpret_cast<jbyte*>(out.data()));
  return out;
}

const uint8_t* data(const std::string& bytes) { return reinterpret_cast<const uint8_t*>(bytes.data()); }

jbyteArray bytes(JNIEnv* env, const char* text) {
  const jsize length = jsize(std::strlen(text));
  jbyteArray out = env->NewByteArray(length);
  if (out) env->SetByteArrayRegion(out, 0, length, reinterpret_cast<const jbyte*>(text));
  return out;
}

jboolean boot(JNIEnv* env, jobject, jbyteArray config) { return hex_boot(text(env, config).c_str()) != 0; }

jboolean surface(JNIEnv* env, jobject, jobject surface, jint width, jint height, jfloat scale,
                 jfloat left, jfloat top, jfloat right, jfloat bottom) {
  ANativeWindow* window = surface ? ANativeWindow_fromSurface(env, surface) : nullptr;
  if (surface && !window) return false;
  const bool ok = hex_surface(window, uint32_t(width), uint32_t(height), scale, left, top, right, bottom) != 0;
  if (window) ANativeWindow_release(window);   // fromSurface acquired it, hex_surface holds its own
  return ok;
}

jboolean asset(JNIEnv* env, jobject, jbyteArray name, jbyteArray bytes) {
  const std::string file = text(env, bytes);
  return hex_asset(text(env, name).c_str(), data(file), uint32_t(file.size())) != 0;
}

jint frame(JNIEnv*, jobject, jdouble nowMs) { return jint(hex_frame(nowMs)); }

jint input(JNIEnv* env, jobject, jint src, jint peer, jbyteArray packet, jdouble nowMs, jbyteArray reply) {
  const std::string in = text(env, packet);
  uint8_t out[4096];
  const uint32_t result = hex_in(src, peer, data(in), uint32_t(in.size()), nowMs, out, sizeof out);
  env->SetByteArrayRegion(reply, 0, jsize(HEX_REPLY_LEN(result)), reinterpret_cast<const jbyte*>(out));
  return jint(result);
}

jint event(JNIEnv*, jobject, jint event, jint arg, jdouble nowMs) { return jint(hex_event(event, arg, nowMs)); }

jbyteArray drain(JNIEnv* env, jobject) { return bytes(env, hex_drain()); }

void textBitmap(JNIEnv* env, jobject, jint id, jint width, jint height, jint baseline, jobject rgba) {
  hex_text(id, uint32_t(width), uint32_t(height), baseline,
           static_cast<const uint8_t*>(env->GetDirectBufferAddress(rgba)));
}

jboolean fixture(JNIEnv* env, jobject, jbyteArray scenario) { return hex_fixture(text(env, scenario).c_str()) != 0; }
jbyteArray state(JNIEnv* env, jobject) { return bytes(env, hex_state()); }
jbyteArray perf(JNIEnv* env, jobject) { return bytes(env, hex_perf()); }
jbyteArray error(JNIEnv* env, jobject) { return bytes(env, hex_error()); }

const JNINativeMethod METHODS[] = {
    {"boot", "([B)Z", reinterpret_cast<void*>(boot)},
    {"surface", "(Landroid/view/Surface;IIFFFFF)Z", reinterpret_cast<void*>(surface)},
    {"asset", "([B[B)Z", reinterpret_cast<void*>(asset)},
    {"frame", "(D)I", reinterpret_cast<void*>(frame)},
    {"input", "(II[BD[B)I", reinterpret_cast<void*>(input)},
    {"event", "(IID)I", reinterpret_cast<void*>(event)},
    {"drain", "()[B", reinterpret_cast<void*>(drain)},
    {"text", "(IIIILjava/nio/ByteBuffer;)V", reinterpret_cast<void*>(textBitmap)},
    {"fixture", "([B)Z", reinterpret_cast<void*>(fixture)},
    {"state", "()[B", reinterpret_cast<void*>(state)},
    {"perf", "()[B", reinterpret_cast<void*>(perf)},
    {"error", "()[B", reinterpret_cast<void*>(error)},
};

}  // namespace

extern "C" JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  JNIEnv* env = nullptr;
  if (vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) return JNI_ERR;
  jclass hex = env->FindClass("com/hexstacker/tv/Hex");
  if (!hex || env->RegisterNatives(hex, METHODS, sizeof METHODS / sizeof *METHODS) != JNI_OK) return JNI_ERR;
  return JNI_VERSION_1_6;
}
