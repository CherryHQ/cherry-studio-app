// Parses each U+001E-separated Markdown document with the parser flags Cherry Mobile's message
// renderer reaches (GFM, default autolinks and admonitions, LaTeX math, superscript) and prints
// one line of inline spans per document.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "enrmrkd.h"

static int block(ENRMRKD_BLOCKTYPE type, void *detail, void *userdata) { return 0; }

static const char *span_name(ENRMRKD_SPANTYPE type) {
  switch (type) {
    case ENRMRKD_SPAN_EM: return "em";
    case ENRMRKD_SPAN_STRONG: return "strong";
    case ENRMRKD_SPAN_CODE: return "code";
    case ENRMRKD_SPAN_DEL: return "del";
    case ENRMRKD_SPAN_LATEXMATH: return "math";
    case ENRMRKD_SPAN_LATEXMATH_DISPLAY: return "dmath";
    case ENRMRKD_SPAN_SUPERSCRIPT: return "sup";
    case ENRMRKD_SPAN_A: return "a";
    default: return "span";
  }
}

static int enter_span(ENRMRKD_SPANTYPE type, void *detail, void *userdata) {
  printf("<%s>", span_name(type));
  return 0;
}

static int leave_span(ENRMRKD_SPANTYPE type, void *detail, void *userdata) {
  printf("</%s>", span_name(type));
  return 0;
}

static int text(ENRMRKD_TEXTTYPE type, const ENRMRKD_CHAR *value, ENRMRKD_SIZE size, void *userdata) {
  if (type == ENRMRKD_TEXT_SOFTBR || type == ENRMRKD_TEXT_BR) fputc(' ', stdout);
  else fwrite(value, 1, size, stdout);
  return 0;
}

int main(void) {
  ENRMRKD_PARSER parser = {0};
  parser.flags = ENRMRKD_FLAG_NOHTMLSPANS | ENRMRKD_FLAG_SPOILERS | ENRMRKD_FLAG_TABLES | ENRMRKD_FLAG_STRIKETHROUGH |
                 ENRMRKD_FLAG_TASKLISTS | ENRMRKD_FLAG_PERMISSIVEAUTOLINKS | ENRMRKD_FLAG_LATEXMATHSPANS |
                 ENRMRKD_FLAG_SUPERSCRIPTS | ENRMRKD_FLAG_ADMONITIONS;
  parser.enter_block = block;
  parser.leave_block = block;
  parser.enter_span = enter_span;
  parser.leave_span = leave_span;
  parser.text = text;

  size_t capacity = 1 << 16, length = 0;
  char *input = malloc(capacity);
  size_t read;
  while ((read = fread(input + length, 1, capacity - length, stdin)) > 0) {
    length += read;
    if (length == capacity) input = realloc(input, capacity *= 2);
  }

  size_t start = 0;
  for (size_t index = 0; index <= length; index++) {
    if (index < length && input[index] != '\x1e') continue;
    enrmrkd_parse(input + start, (ENRMRKD_SIZE)(index - start), &parser, NULL);
    fputc('\n', stdout);
    start = index + 1;
  }
  free(input);
  return 0;
}
