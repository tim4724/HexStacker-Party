# IMPORTED interface over an installed Filament SDK. FILAMENT_SDK must point at
# the install root: the directory holding include/filament/Engine.h and lib/.
# Platform-agnostic: each target points at its own SDK build (web:
# out/wasm-release/filament; tvOS and Android: the fork's build.sh -p tvos /
# -p android), see native/scripts/build-*.sh.

if (NOT DEFINED FILAMENT_SDK OR NOT EXISTS "${FILAMENT_SDK}/include/filament/Engine.h")
    message(FATAL_ERROR
        "FILAMENT_SDK not set or invalid: '${FILAMENT_SDK}'. Point it at an installed "
        "Filament SDK root (native/scripts/build-web.sh builds and installs the web one)")
endif()

# Link every installed archive; the linker dead-strips what the app does not use.
#
# ONE SLICE ONLY. `build.sh -p android` installs EVERY ABI it built under a
# single root (lib/arm64-v8a, lib/armeabi-v7a), so the bare lib/*/*.a glob would
# put two architectures' archives on one link line. Prefer the ABI subdirectory
# the toolchain named when it exists; the general case is caught below.
if (ANDROID AND IS_DIRECTORY "${FILAMENT_SDK}/lib/${ANDROID_ABI}")
    file(GLOB HEX_FILAMENT_ARCHIVES "${FILAMENT_SDK}/lib/${ANDROID_ABI}/*.a")
else()
    file(GLOB HEX_FILAMENT_ARCHIVES
            "${FILAMENT_SDK}/lib/*.a"
            "${FILAMENT_SDK}/lib/*/*.a")
endif()
list(LENGTH HEX_FILAMENT_ARCHIVES HEX_FILAMENT_ARCHIVE_COUNT)
if (HEX_FILAMENT_ARCHIVE_COUNT EQUAL 0)
    message(FATAL_ERROR "no static libs under ${FILAMENT_SDK}/lib: incomplete SDK install")
endif()

# TWO SLICES ON ONE LINK LINE, caught by name instead of by symptom. Apple TV
# device and simulator are both arm64 and Android installs every ABI together,
# so in both cases the wrong FILAMENT_SDK root produces a link that LOOKS
# plausible and ends in an unresolved-symbol wall or a crash on the first draw.
# A repeated basename is the tell.
set(HEX_FILAMENT_SEEN "")
foreach(archive ${HEX_FILAMENT_ARCHIVES})
    get_filename_component(HEX_FILAMENT_BASE "${archive}" NAME)
    if ("${HEX_FILAMENT_BASE}" IN_LIST HEX_FILAMENT_SEEN)
        message(FATAL_ERROR
            "FILAMENT_SDK='${FILAMENT_SDK}' holds more than one slice: ${HEX_FILAMENT_BASE} "
            "appears twice under lib/. Point it at ONE architecture's install tree "
            "(Android: lib/<abi>; tvOS: filament-appletvos / filament-appletvsimulator, "
            "never the xcframework root).")
    endif()
    list(APPEND HEX_FILAMENT_SEEN "${HEX_FILAMENT_BASE}")
endforeach()

add_library(filament-sdk INTERFACE)
target_include_directories(filament-sdk INTERFACE "${FILAMENT_SDK}/include")
# Two headers an installed SDK includes but does not ship: <utils/api_level.h>
# (and <utils/android/PerformanceHintManager.h>), reached from PlatformEGLAndroid.h,
# and <bluevk/BlueVK.h>. Both live only in the CHECKOUT the install was built
# from, three levels above the SDK root. Appended AFTER the SDK's own include
# dir so an installed header still wins, and only where they exist.
get_filename_component(HEX_FILAMENT_CHECKOUT "${FILAMENT_SDK}/../../.." ABSOLUTE)
if (EXISTS "${HEX_FILAMENT_CHECKOUT}/libs/bluevk/include/bluevk/BlueVK.h")
    target_include_directories(filament-sdk INTERFACE
            "${HEX_FILAMENT_CHECKOUT}/libs/bluevk/include")
endif()
if (EXISTS "${HEX_FILAMENT_CHECKOUT}/libs/utils/include/utils/api_level.h")
    target_include_directories(filament-sdk INTERFACE
            "${HEX_FILAMENT_CHECKOUT}/libs/utils/include")
endif()
target_link_libraries(filament-sdk INTERFACE ${HEX_FILAMENT_ARCHIVES})
