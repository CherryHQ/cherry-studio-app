#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>

// Search only the mounted row, without starting selection or changing the attributed string.
static BOOL FindPassage(UIView *view, NSString *passage, UITextView **found, NSUInteger *offset) {
  if (view.hidden || view.alpha == 0) return YES;
  if ([view isKindOfClass:UITextView.class]) {
    UITextView *text = (UITextView *)view;
    if (text.editable) return YES;
    NSString *string = text.textStorage.string;
    NSRange hit = [string rangeOfString:passage options:NSLiteralSearch];
    if (hit.location == NSNotFound) return YES;
    if (*found || [string rangeOfString:passage options:NSLiteralSearch
                                 range:NSMakeRange(hit.location + 1, string.length - hit.location - 1)].location != NSNotFound)
      return NO;
    *found = text;
    *offset = hit.location;
    return YES;
  }
  for (UIView *child in view.subviews) {
    if (!FindPassage(child, passage, found, offset)) return NO;
  }
  return YES;
}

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
  UITextView *text = nil;
  NSUInteger offset = 0;
  if (!row.window || start < 0 || length <= 0 || start + length > passage.length ||
      !FindPassage(row, passage, &text, &offset) || !text) {
    resolve(nil);
    return;
  }
  UITextPosition *from = [text positionFromPosition:text.beginningOfDocument offset:offset + (NSUInteger)start];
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
