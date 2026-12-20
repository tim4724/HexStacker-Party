# R8 keep rules for the release build.
# OkHttp, Media3, Compose and kotlinx-coroutines ship their own consumer rules;
# we only need WebRTC and kotlinx.serialization here.

# ---- WebRTC: org.webrtc + the jni_zero JNI glue ----
# libjingle_peerconnection_so.so registers natives and FindClass()es these Java
# classes from its JNI_OnLoad — references R8 can't see, so it strips them and the
# native load aborts (ClassNotFoundException: org.jni_zero.JniInit -> SIGTRAP on the
# fastlane thread). Keep both packages intact. The AAR ships no consumer rules.
-keep class org.webrtc.** { *; }
-keep class org.jni_zero.** { *; }
-dontwarn org.webrtc.**
-dontwarn org.jni_zero.**

# ---- The engine ----
# JNI_OnLoad (native/abi/hex_jni.cc) registers every function on this class by name,
# called or not: one that R8 removed or renamed fails the load.
-keep class com.hexstacker.tv.Hex { native <methods>; }

# ---- kotlinx.serialization ----
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.**

# Keep generated serializers and the serializer() lookups everywhere.
-keep,includedescriptorclasses class **$$serializer { *; }
-keepclassmembers @kotlinx.serialization.Serializable class ** {
    *** Companion;
    *** INSTANCE;
}
-keepclasseswithmembers class ** {
    kotlinx.serialization.KSerializer serializer(...);
}

# ---- kotlinx-coroutines: keep the atomic field updaters (belt-and-suspenders) ----
-keepclassmembers class kotlinx.coroutines.** {
    volatile <fields>;
}
-dontwarn kotlinx.coroutines.**
