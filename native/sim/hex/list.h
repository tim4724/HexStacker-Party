// A fixed-capacity list, so the simulation never allocates.
#pragma once

namespace hex {

template <class T, int N>
struct List {
  T items[N] = {};
  int count = 0;

  // A full list drops its oldest item; where that could happen, the type says
  // why it does not matter.
  void push(const T& item) {
    if (count == N) shift();
    items[count++] = item;
  }
  T pop() { return items[--count]; }
  T shift() {
    const T first = items[0];
    count--;
    for (int i = 0; i < count; i++) items[i] = items[i + 1];
    return first;
  }
  void clear() { count = 0; }

  T& operator[](int i) { return items[i]; }
  const T& operator[](int i) const { return items[i]; }
  T* begin() { return items; }
  T* end() { return items + count; }
  const T* begin() const { return items; }
  const T* end() const { return items + count; }
};

}  // namespace hex
