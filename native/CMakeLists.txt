cmake_minimum_required(VERSION 3.21)
project(hex-native LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Sources are globbed per directory and tests are discovered, so adding a file
# never needs an edit here. CONFIGURE_DEPENDS re-runs the globs on every build.
#
#   <lib>/hex/*.cc        the library of that directory (json, sim, room, session, scene)
#   render/picture.cc     what hex_core.cc draws with; no Filament in it
#   render/host.cc, *.mat the Filament host behind it, only with -DFILAMENT_SDK. Without
#                         one, test/testsupport/recording_host.cc takes its place
#   abi/hex_surface_*.cc  one per platform, picked by the target platform
#   test/<name>_check.cc  the ctests <name> and record_<name>

# ---- ccache, when it is installed -------------------------------------------
# Worktrees share compiles only if ccache ignores where a tree sits: BASEDIR
# makes the hashed paths relative to $HOME, NOHASHDIR keeps the cwd out of the
# hash. Passed through `cmake -E env` so the user's global ccache config is left
# alone. Your own CMAKE_CXX_COMPILER_LAUNCHER wins.
find_program(HEX_CCACHE ccache)
if(HEX_CCACHE AND NOT CMAKE_CXX_COMPILER_LAUNCHER)
  set(CMAKE_CXX_COMPILER_LAUNCHER ${CMAKE_COMMAND} -E env
      CCACHE_BASEDIR=$ENV{HOME} CCACHE_NOHASHDIR=1 ${HEX_CCACHE})
  set(CMAKE_OBJCXX_COMPILER_LAUNCHER ${CMAKE_CXX_COMPILER_LAUNCHER})
endif()

if(CMAKE_SYSTEM_NAME STREQUAL "tvOS")
  enable_language(OBJCXX)   # abi/hex_surface_tvos.mm
endif()

# ---- Strict FP ---------------------------------------------------------------
# The corpora are replayed exactly on every platform. Apple clang and NDK clang
# default -ffp-contract to a fusing mode and wasm cannot fuse, so contraction is
# off everywhere, and no fast-math, ever.
add_library(hex_strict_fp INTERFACE)
target_compile_options(hex_strict_fp INTERFACE -ffp-contract=off -fno-fast-math)

# On our code only, never on vendor/.
add_library(hex_warnings INTERFACE)
target_compile_options(hex_warnings INTERFACE -Wall -Wextra -Wno-unused-parameter)

# ---- Vendored google/double-conversion --------------------------------------
file(GLOB HEX_DC_SOURCES ${CMAKE_CURRENT_SOURCE_DIR}/vendor/double-conversion/double-conversion/*.cc)
add_library(hex_double_conversion STATIC ${HEX_DC_SOURCES})
target_include_directories(hex_double_conversion PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/vendor/double-conversion)
target_link_libraries(hex_double_conversion PUBLIC hex_strict_fp)

# ---- The libraries -----------------------------------------------------------
# hex_library(<target> <dir> [deps...]): <dir>/hex/*.cc as a static library whose
# headers are included as "hex/<name>.h". A directory without a source yet is an
# INTERFACE library, so its dependents configure from day one.
#
# A library sees its own headers and its dependencies', nothing else. That is
# what keeps hex_scene free of session and room headers: it links hex_sim only.
set(HEX_CORE_SOURCES ${CMAKE_CURRENT_SOURCE_DIR}/abi/hex_core.cc ${CMAKE_CURRENT_SOURCE_DIR}/render/picture.cc)
set(HEX_RECORDING_HOST ${CMAKE_CURRENT_SOURCE_DIR}/test/testsupport/recording_host.cc)
set(HEX_APP_SOURCES ${HEX_DC_SOURCES} ${HEX_CORE_SOURCES})
set(HEX_APP_INCLUDES
  ${CMAKE_CURRENT_SOURCE_DIR}/abi
  ${CMAKE_CURRENT_SOURCE_DIR}/render
  ${CMAKE_CURRENT_SOURCE_DIR}/vendor/stb
  ${CMAKE_CURRENT_SOURCE_DIR}/vendor/double-conversion)

function(hex_library target dir)
  file(GLOB sources CONFIGURE_DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/${dir}/hex/*.cc)
  if(sources)
    add_library(${target} STATIC ${sources})
    set(scope PUBLIC)
  else()
    add_library(${target} INTERFACE)
    set(scope INTERFACE)
  endif()
  target_include_directories(${target} ${scope} ${CMAKE_CURRENT_SOURCE_DIR}/${dir})
  target_link_libraries(${target} ${scope} ${ARGN} hex_strict_fp hex_warnings)
  set(HEX_APP_SOURCES ${HEX_APP_SOURCES} ${sources} PARENT_SCOPE)
  set(HEX_APP_INCLUDES ${HEX_APP_INCLUDES} ${CMAKE_CURRENT_SOURCE_DIR}/${dir} PARENT_SCOPE)
endfunction()

hex_library(hex_json    json    hex_double_conversion)
hex_library(hex_sim     sim     hex_json)
hex_library(hex_room    room    hex_json)
hex_library(hex_session session hex_sim hex_room hex_json)
hex_library(hex_scene   scene   hex_sim)

# ---- The ABI without a GPU ---------------------------------------------------
# abi/hex_core.cc on the recording host: what the checks drive through hex.h.
add_library(hex_abi STATIC ${HEX_CORE_SOURCES} abi/hex_surface_none.cc ${HEX_RECORDING_HOST})
target_include_directories(hex_abi PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/abi ${CMAKE_CURRENT_SOURCE_DIR}/render)
target_link_libraries(hex_abi PUBLIC hex_session hex_scene)

# ---- Checks ------------------------------------------------------------------
# Every test/<name>_check.cc is one executable and two ctests. Its command line
# is the one in test/testsupport/corpus_record.h:
#
#   <name>          <name>_check <tests/fixtures>
#   record_<name>   <name>_check --record <tests/fixtures> --out=<scratch>, then
#                   <name>_check <scratch> (cmake/record_roundtrip.cmake)
#
# A check links every library; an archive it does not reference stays out.
add_library(hex_testsupport INTERFACE)
target_include_directories(hex_testsupport INTERFACE ${CMAKE_CURRENT_SOURCE_DIR}/test/testsupport)

# Checks whose corpus, or a part of it, is authored by C++ from the start: their
# re-record must also equal the committed file byte for byte.
set(HEX_RECORD_BYTE_IDENTICAL scene_golden session)

# Under emscripten the checks run in Node (-DCMAKE_CROSSCOMPILING_EMULATOR):
# NODERAWFS reads the fixtures off the host file system, EXIT_RUNTIME lets ctest
# see the exit code, and the stack is the browser module's: a match alone is larger
# than the default. On the check executables only, never on the browser module.
function(hex_emscripten_cli target)
  if(EMSCRIPTEN)
    target_link_options(${target} PRIVATE -sNODERAWFS=1 -sALLOW_MEMORY_GROWTH=1 -sEXIT_RUNTIME=1 -sSTACK_SIZE=1MB)
  endif()
endfunction()

enable_testing()
get_filename_component(HEX_FIXTURES ${CMAKE_CURRENT_SOURCE_DIR}/../tests/fixtures ABSOLUTE)
file(GLOB HEX_CHECKS CONFIGURE_DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/test/*_check.cc)
foreach(source ${HEX_CHECKS})
  get_filename_component(check ${source} NAME_WE)
  string(REGEX REPLACE "_check$" "" name ${check})
  add_executable(${check} ${source})
  target_link_libraries(${check} PRIVATE hex_abi hex_testsupport)
  hex_emscripten_cli(${check})
  add_test(NAME ${name} COMMAND ${check} ${HEX_FIXTURES})
  set(bytes "")
  if(name IN_LIST HEX_RECORD_BYTE_IDENTICAL)
    set(bytes -DBYTES=1)
  endif()
  add_test(NAME record_${name}
    COMMAND ${CMAKE_COMMAND}
      -DCLI=$<TARGET_FILE:${check}>
      "-DEMULATOR=${CMAKE_CROSSCOMPILING_EMULATOR}"
      -DFIXTURES=${HEX_FIXTURES}
      -DOUT=${CMAKE_CURRENT_BINARY_DIR}/rerecord/${name}
      ${bytes}
      -P ${CMAKE_CURRENT_SOURCE_DIR}/cmake/record_roundtrip.cmake)
endforeach()

# ---- The Filament host -------------------------------------------------------
# Only with -DFILAMENT_SDK, which is what lets CI configure this tree without
# one. render/host.cc plus the platform's surface file, as OBJECTS that go into the
# app module whole. C++20 without RTTI and exceptions, like Filament.
#
# Every render/<name>.mat is compiled per build by the pinned fork's own matc
# (a .filamat is MATERIAL_VERSION locked to its tree) and embedded:
#   static const uint8_t SPRITE[] = {
#   #include "sprite.filamat.inc"
#   };
if(DEFINED FILAMENT_SDK)
  include(cmake/FilamentSdk.cmake)
  if(EMSCRIPTEN)
    set(surface hex_surface_web.cc)
  elseif(CMAKE_SYSTEM_NAME STREQUAL "tvOS")
    set(surface hex_surface_tvos.mm)
  elseif(ANDROID)
    set(surface hex_surface_android.cc)
  else()
    message(FATAL_ERROR "FILAMENT_SDK is for the web, tvOS and Android builds (native/scripts/build-*.sh)")
  endif()
  file(GLOB HEX_MATERIALS CONFIGURE_DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/render/*.mat)

  add_library(hex_render OBJECT render/host.cc abi/${surface})
  set_target_properties(hex_render PROPERTIES CXX_STANDARD 20 OBJCXX_STANDARD 20)
  # -fno-objc-exceptions: an ObjC++ unit defines __EXCEPTIONS anyway, and
  # Filament's robin-map `throw` then fails to compile.
  target_compile_options(hex_render PRIVATE -fno-rtti -fno-exceptions
    $<$<COMPILE_LANGUAGE:OBJCXX>:-fno-objc-exceptions>)
  # Of ours it sees the ABI and the scene, nothing else.
  target_include_directories(hex_render PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/abi ${CMAKE_CURRENT_SOURCE_DIR}/render ${CMAKE_CURRENT_SOURCE_DIR}/vendor/stb)
  target_link_libraries(hex_render PRIVATE filament-sdk hex_scene)

  if(HEX_MATERIALS)
    # The checkout's own host matc, never one from PATH.
    find_program(HEX_MATC matc NO_DEFAULT_PATH PATHS
      ${HEX_FILAMENT_CHECKOUT}/out/cmake-release/tools/matc
      ${HEX_FILAMENT_CHECKOUT}/out/prebuilt-tools-release/tools/matc)
    if(NOT HEX_MATC)
      message(FATAL_ERROR "no matc under ${HEX_FILAMENT_CHECKOUT}/out: build the fork's host tools, or pass -DHEX_MATC")
    endif()
    # Default optimisation, never -Os: for GL it skips spirv-opt.
    set(api opengl)
    if(APPLE)
      set(api metal)
    endif()
    foreach(material ${HEX_MATERIALS})
      get_filename_component(name ${material} NAME_WE)
      set(blob ${CMAKE_CURRENT_BINARY_DIR}/materials/${name}.filamat)
      add_custom_command(OUTPUT ${blob}.inc
        COMMAND ${CMAKE_COMMAND} -E make_directory ${CMAKE_CURRENT_BINARY_DIR}/materials
        COMMAND ${HEX_MATC} -a ${api} -p mobile -o ${blob} ${material}
        COMMAND ${CMAKE_COMMAND} -DIN=${blob} -DOUT=${blob}.inc
                -P ${CMAKE_CURRENT_SOURCE_DIR}/cmake/embed.cmake
        DEPENDS ${material} ${HEX_MATC} ${CMAKE_CURRENT_SOURCE_DIR}/cmake/embed.cmake
        VERBATIM)
      target_sources(hex_render PRIVATE ${blob}.inc)
    endforeach()
    target_include_directories(hex_render PRIVATE ${CMAKE_CURRENT_BINARY_DIR}/materials)
  endif()
endif()

# ---- App modules -------------------------------------------------------------
# Each compiles HEX_APP_SOURCES (every library source and abi/hex_core.cc) INTO
# the module instead of linking the archives: an EMSCRIPTEN_KEEPALIVE export in
# an archive member nothing references would be dropped, and the tvOS app links
# one .a. The Filament host and the surface file join when there is an SDK.
function(hex_module target)
  target_include_directories(${target} PRIVATE ${HEX_APP_INCLUDES})
  target_link_libraries(${target} PRIVATE hex_strict_fp)
  get_target_property(type ${target} TYPE)
  if(TARGET hex_render AND NOT type STREQUAL OBJECT_LIBRARY)
    target_sources(${target} PRIVATE $<TARGET_OBJECTS:hex_render>)
    target_link_libraries(${target} PRIVATE filament-sdk)
  endif()
endfunction()

# Web: hexcore.js + hexcore.wasm, a classic script (no EXPORT_ES6: the glue
# rides inside the display bundle). Without an SDK this is CI's link check of
# the browser ABI. Never -sFULL_ES3: its client-side-array emulation costs a
# blocking GPU round trip per vertex-array bind.
if(EMSCRIPTEN)
  add_executable(hexcore_web ${HEX_APP_SOURCES})
  hex_module(hexcore_web)
  set_target_properties(hexcore_web PROPERTIES OUTPUT_NAME hexcore)
  target_link_options(hexcore_web PRIVATE
    -O2 --no-entry -sMODULARIZE=1 -sEXPORT_NAME=createHexCore -sENVIRONMENT=web,node
    -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1MB -sASSERTIONS=0
    "-sEXPORTED_FUNCTIONS=_malloc,_free"
    "-sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString")
  if(NOT TARGET hex_render)
    target_sources(hexcore_web PRIVATE ${HEX_RECORDING_HOST})
  else()
    target_link_options(hexcore_web PRIVATE -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2
      --js-library ${CMAKE_CURRENT_SOURCE_DIR}/abi/gl_map_buffer_stubs.js)
  endif()
endif()

# tvOS: libhexcore_tvos.a, configured once per SDK (device and simulator are
# both arm64, so there is no fat library).
if(CMAKE_SYSTEM_NAME STREQUAL "tvOS")
  add_library(hexcore_tvos STATIC ${HEX_APP_SOURCES})
  hex_module(hexcore_tvos)
endif()

# Android: libhexcore.so, exporting JNI_OnLoad only (abi/hex_android.map).
# Without an SDK or before abi/hex_jni.cc exists it is an OBJECT library: CI's
# check that everything compiles under NDK clang. hex_jni.cc is compiled in both
# shapes, so it includes nothing of Filament.
if(ANDROID)
  file(GLOB HEX_JNI CONFIGURE_DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/abi/hex_jni.cc)
  if(TARGET hex_render AND HEX_JNI)
    add_library(hexcore_android SHARED ${HEX_APP_SOURCES} ${HEX_JNI})
    set_target_properties(hexcore_android PROPERTIES OUTPUT_NAME hexcore)
    set(map ${CMAKE_CURRENT_SOURCE_DIR}/abi/hex_android.map)
    target_link_options(hexcore_android PRIVATE
      "-Wl,--version-script=${map}" -Wl,--gc-sections "-Wl,--exclude-libs,ALL")
    set_property(TARGET hexcore_android APPEND PROPERTY LINK_DEPENDS ${map})
    target_link_libraries(hexcore_android PRIVATE android log EGL GLESv3)
  else()
    add_library(hexcore_android OBJECT ${HEX_APP_SOURCES} ${HEX_JNI})
  endif()
  hex_module(hexcore_android)
endif()
