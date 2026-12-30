#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>

namespace {
struct PassageHit {
  NSString *passage;
  NSString *keyword;
  NSUInteger start;
  UITextView *found = nil;
  NSUInteger offset = 0;
  bool needsContext = false;

  PassageHit(NSString *text, NSRange range)
      : passage(text), keyword([text substringWithRange:range]), start(range.location) {}
};

NSUInteger IndexOf(NSString *text, NSString *query, NSUInteger from) {
  return [text rangeOfString:query options:NSLiteralSearch range:NSMakeRange(from, text.length - from)].location;
}

// Snippets flatten Markdown breaks. Only require the sentence when the keyword repeats.
bool VisitText(UITextView *view, PassageHit &hit) {
  NSString *text = view.textStorage.string;
  NSUInteger from = 0;
  if (!hit.needsContext) {
    NSUInteger index = IndexOf(text, hit.keyword, 0);
    if (index == NSNotFound) return true;
    if (!hit.found) {
      hit.found = view;
      hit.offset = index;
      index = IndexOf(text, hit.keyword, index + 1);
      if (index == NSNotFound) return true;
    }
    if (hit.keyword.length == hit.passage.length) return false;
    // Check only the first hit's immediate context, then continue from the second hit.
    hit.needsContext = true;
    NSString *first = hit.found.textStorage.string;
    if (hit.offset < hit.start || hit.offset - hit.start + hit.passage.length > first.length ||
        [first compare:hit.passage options:NSLiteralSearch
                 range:NSMakeRange(hit.offset - hit.start, hit.passage.length)] != NSOrderedSame) {
      hit.found = nil;
    }
    from = index > hit.start ? index - hit.start : 0;
  }
  NSUInteger index = IndexOf(text, hit.passage, from);
  if (index == NSNotFound) return true;
  if (hit.found || IndexOf(text, hit.passage, index + 1) != NSNotFound) return false;
  hit.found = view;
  hit.offset = index + hit.start;
  return true;
}

// Search only the mounted row, without starting selection or changing the attributed string.
bool FindPassage(UIView *view, PassageHit &hit) {
  if (view.hidden || view.alpha == 0) return true;
  if ([view isKindOfClass:UITextView.class]) {
    UITextView *text = (UITextView *)view;
    return text.editable || VisitText(text, hit);
  }
  for (UIView *child in view.subviews) {
    if (!FindPassage(child, hit)) return false;
  }
  return true;
}
} // namespace

// Only search the message's registered prose blocks. A long reply can contain
// several independent native text views, even within a single Markdown part.
static void FindTextView(UIView *view, CGPoint point, UITextView **best, CGFloat *distance) {
  if (!view.window || view.hidden || view.alpha == 0 || *distance == 0) return;
  if ([view isKindOfClass:UITextView.class]) {
    UITextView *text = (UITextView *)view;
    if (text.editable || !text.selectable || !text.textStorage.length) return;
    CGRect box = [text convertRect:text.bounds toView:text.window];
    CGFloat dx = MAX(0, MAX(CGRectGetMinX(box) - point.x, point.x - CGRectGetMaxX(box)));
    CGFloat dy = MAX(0, MAX(CGRectGetMinY(box) - point.y, point.y - CGRectGetMaxY(box)));
    CGFloat d = dx * dx + dy * dy;
    if (d < *distance) {
      *distance = d;
      *best = text;
    }
    return;
  }
  for (UIView *child in view.subviews) FindTextView(child, point, best, distance);
}

@interface CherryMessageSelection : NSObject <RCTBridgeModule, UIGestureRecognizerDelegate>
@end

@implementation CherryMessageSelection {
  __weak UITextView *_text;
  NSNumber *_owner;
  RCTPromiseResolveBlock _resolve;
  UITapGestureRecognizer *_tap;
}

@synthesize viewRegistry_DEPRECATED = _viewRegistry_DEPRECATED;
RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup { return NO; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }

RCT_EXPORT_METHOD(locate:(double)tag
                  passage:(NSString *)passage
                  start:(double)start
                  length:(double)length
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject) {
  UIView *row = [self.viewRegistry_DEPRECATED viewForReactTag:@(tag)];
  if (!row.window || start < 0 || length <= 0 || start + length > passage.length) {
    resolve(nil);
    return;
  }
  PassageHit hit(passage, NSMakeRange((NSUInteger)start, (NSUInteger)length));
  if (!FindPassage(row, hit) || !hit.found) {
    resolve(nil);
    return;
  }
  UITextView *text = hit.found;
  UITextPosition *from = [text positionFromPosition:text.beginningOfDocument offset:hit.offset];
  UITextPosition *to = from ? [text positionFromPosition:from offset:(NSInteger)length] : nil;
  UITextRange *range = to ? [text textRangeFromPosition:from toPosition:to] : nil;
  NSMutableArray *rects = [NSMutableArray array];
  if (range) {
    for (UITextSelectionRect *selection in [text selectionRectsForRange:range]) {
      CGRect rect = [text convertRect:selection.rect toView:row];
      if (CGRectIsEmpty(rect) || !CGRectContainsRect(row.bounds, rect)) continue;
      [rects addObject:@{@"left": @(rect.origin.x), @"top": @(rect.origin.y),
                         @"width": @(rect.size.width), @"height": @(rect.size.height)}];
    }
  }
  resolve(rects);
}

RCT_EXPORT_METHOD(select:(NSArray<NSNumber *> *)tags
                  x:(double)x
                  y:(double)y
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject) {
  [self finish];
  CGPoint point = CGPointMake(x, y);
  CGFloat distance = CGFLOAT_MAX;
  UITextView *text = nil;
  for (NSNumber *tag in tags) {
    UIView *root = [self.viewRegistry_DEPRECATED viewForReactTag:tag];
    FindTextView(root, point, &text, &distance);
  }
  UITextPosition *position = [text closestPositionToPoint:[text convertPoint:point fromView:text.window]];
  if (!position || ![text becomeFirstResponder]) {
    resolve(nil);
    return;
  }

  _owner = tags.firstObject;
  _resolve = [resolve copy];
  _text = text;
  // Use the renderer's own responder and delegate. UIKit supplies the handles
  // and the renderer contributes its existing Copy, Markdown and Quote actions.
  text.selectedTextRange = [text textRangeFromPosition:position toPosition:position];
  [text select:nil];
  if (!text.selectedRange.length) {
    NSRange character = [text.textStorage.string rangeOfComposedCharacterSequenceAtIndex:
        MIN(text.selectedRange.location, text.textStorage.length - 1)];
    text.selectedRange = character;
  }

  _tap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(tapped:)];
  _tap.cancelsTouchesInView = NO;
  _tap.delaysTouchesEnded = NO;
  _tap.delegate = self;
  [text.window addGestureRecognizer:_tap];
  [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(ended:)
      name:UITextViewTextDidEndEditingNotification object:text];
  [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(ended:)
      name:UIApplicationWillResignActiveNotification object:nil];
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer
    shouldRecognizeSimultaneouslyWithGestureRecognizer:(UIGestureRecognizer *)other {
  return YES;
}

- (void)tapped:(UITapGestureRecognizer *)tap {
  UITextView *text = _text;
  if (!text || !CGRectContainsPoint(text.bounds, [tap locationInView:text]) ||
      !text.selectedRange.length || !text.isFirstResponder) {
    [self finish];
  }
}

- (void)ended:(NSNotification *)notification { [self finish]; }

RCT_EXPORT_METHOD(dismiss:(double)tag) {
  if ([_owner isEqualToNumber:@(tag)]) [self finish];
}

- (void)finish {
  if (!_resolve) return;
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  [_tap.view removeGestureRecognizer:_tap];
  _tap = nil;
  UITextView *text = _text;
  _text = nil;
  _owner = nil;
  RCTPromiseResolveBlock resolve = _resolve;
  _resolve = nil;
  [text resignFirstResponder];
  resolve(nil);
}

@end
