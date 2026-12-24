#!/bin/sh
# The NDK's clang, as BLOOD_CC. Blood 0.0.19 sometimes calls a rotate instruction (llvm.fshl or
# llvm.fshr) without declaring it, and clang before version 19 (NDK r28) refuses that. So declare it
# where it's missing.
for file in "$@"; do
  case $file in
    *.ll)
      for name in fshl fshr; do
        for type in i32 i64; do
          if grep -q "@llvm\.$name\.$type(" "$file" && ! grep -q "^declare $type @llvm\.$name\.$type" "$file"; then
            printf '\ndeclare %s @llvm.%s.%s(%s, %s, %s)\n' "$type" "$name" "$type" "$type" "$type" "$type" >> "$file"
          fi
        done
      done ;;
  esac
done
exec "$BXR_NDK_CLANG" "$@"
