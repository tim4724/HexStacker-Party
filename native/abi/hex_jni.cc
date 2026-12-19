// The JNI half of the Android shell. Also compiled without a Filament SDK
// (CI's compile check), so it includes nothing of it.
//
// Only what the smoke picture needs; com.hexstacker.tv.Hex does not exist yet.
#include <android/native_window_jni.h>
#include <jni.h>

#include "hex.h"

extern "C" int32_t hex_smoke(const uint8_t* atlasPng, uint32_t length);   // render/smoke.cc

namespace {

jint surface(JNIEnv* env, jclass, jobject surface, jint width, jint height, jfloat scale,
             jfloat left, jfloat top, jfloat right, jfloat bottom) {
  ANativeWindow* window = surface ? ANativeWindow_fromSurface(env, surface) : nullptr;
  if (surface && !window) return 0;
  const jint ok = hex_surface(window, uint32_t(width), uint32_t(height), scale, left, top, right, bottom);
  if (window) ANativeWindow_release(window);   // fromSurface acquired it, hex_surface holds its own
  return ok;
}

jint smoke(JNIEnv* env, jclass, jobject atlasPng) {
  return hex_smoke(static_cast<const uint8_t*>(env->GetDirectBufferAddress(atlasPng)),
                   uint32_t(env->GetDirectBufferCapacity(atlasPng)));
}

const JNINativeMethod METHODS[] = {
    {"surface", "(Landroid/view/Surface;IIFFFFF)I", reinterpret_cast<void*>(surface)},
    {"smoke", "(Ljava/nio/ByteBuffer;)I", reinterpret_cast<void*>(smoke)},
};

}  // namespace

extern "C" JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  JNIEnv* env = nullptr;
  if (vm->GetEnv(reinterpret_cast<void**>(&env), JNI_VERSION_1_6) != JNI_OK) return JNI_ERR;
  jclass hex = env->FindClass("com/hexstacker/tv/Hex");
  if (!hex || env->RegisterNatives(hex, METHODS, sizeof METHODS / sizeof *METHODS) != JNI_OK) return JNI_ERR;
  return JNI_VERSION_1_6;
}
