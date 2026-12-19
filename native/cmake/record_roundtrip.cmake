# The body of every record_<name> ctest (native/CMakeLists.txt): run the check's
# --record mode into OUT, then replay OUT with the check's normal comparator.
# With BYTES set, every recorded file must also be byte-identical to the
# committed one. Needs -DCLI -DFIXTURES -DOUT.
#
# Under a cross build the check needs its emulator. add_test() supplies it by
# itself, a cmake -P script must be handed it: EMULATOR, which may be a list.
file(REMOVE_RECURSE "${OUT}")
set(_check ${EMULATOR} "${CLI}")

execute_process(COMMAND ${_check} --record "${FIXTURES}" "--out=${OUT}" RESULT_VARIABLE _rc)
if(NOT _rc EQUAL 0)
  message(FATAL_ERROR "--record failed (exit ${_rc})")
endif()

execute_process(COMMAND ${_check} "${OUT}" RESULT_VARIABLE _rc)
if(NOT _rc EQUAL 0)
  message(FATAL_ERROR "the recorded corpora do not replay (exit ${_rc}): ${OUT}")
endif()

if(BYTES)
  file(GLOB_RECURSE _files RELATIVE "${OUT}" "${OUT}/*")
  if(NOT _files)
    message(FATAL_ERROR "--record wrote nothing to compare under ${OUT}")
  endif()
  foreach(_file ${_files})
    file(SHA256 "${FIXTURES}/${_file}" _want)
    file(SHA256 "${OUT}/${_file}" _got)
    if(NOT _want STREQUAL _got)
      message(FATAL_ERROR
        "the re-recorded corpus differs from the committed one\n  committed ${FIXTURES}/${_file}\n  recorded  ${OUT}/${_file}")
    endif()
  endforeach()
endif()
