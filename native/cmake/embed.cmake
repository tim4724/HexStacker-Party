# A binary file as a comma-separated byte list, for
#   static const uint8_t BLOB[] = {
#   #include "<name>.inc"
#   };
# Needs -DIN -DOUT.
file(READ "${IN}" _hex HEX)
string(REGEX REPLACE "([0-9a-f][0-9a-f])" "0x\\1," _bytes "${_hex}")
file(WRITE "${OUT}" "${_bytes}\n")
