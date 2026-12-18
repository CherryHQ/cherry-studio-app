/**
 * Concentric press-highlight geometry derived from `--radius` (8px) in `@cherrystudio/design-tokens`.
 *
 * The token radius ladder steps by `0.4 * 8px = 3.2px` (`lg` 8px, `xl` 11.2px, `2xl` 14.4px,
 * `3xl` 17.6px, `4xl` 20.8px). Two steps down is `6.4px`, so a uniform `6px` (`1.5`) inset
 * matches every framed surface's concentric inner radius (`outer - inset`) within `0.4px`
 * without ever flaring past the outer corner:
 * - `menu`:  `rounded-4xl` (20.8px) - `p-1.5` (6px) -> `rounded-2xl` (14.4px)
 * - `panel`: `rounded-3xl` (17.6px) - `p-1.5` (6px) -> `rounded-xl`  (11.2px)
 * - `card`:  `rounded-2xl` (14.4px) - `p-1.5` (6px) -> `rounded-lg`  ( 8.0px)
 *
 * Unframed full-width rows (`list`) use an `8px` horizontal inset (`px-2`) and `2px` vertical
 * breathing room (`py-0.5`) with `rounded-xl border-continuous` (11.2px), matching `Drawer.Row`,
 * `SearchPanel.Result`, and `Picker.Option`.
 *
 * Square-cornered press backgrounds are forbidden; `cherry-ui/no-square-press-background` enforces
 * that every pressed fill carries a non-zero corner radius.
 *
 * Android Fabric view-flattening workaround (React Native 0.88.1):
 * `ViewShadowNode` omits `borderRadii` from `formsView`, while both
 * `enableAccumulatedUpdatesInRawPropsAndroid` and `enablePropsUpdateReconciliationAndroid` are
 * false. An always-mounted `<View>` that carries `rounded-*` while flattened at rest drops its
 * unchanged `borderRadius` on Android when it later gains a fill, border, shadow, or clip.
 * `cherry-ui/no-flattenable-rounded-view` enforces `collapsable={false}` (or conditional mounting)
 * on those views; remove the workaround once React Native enables accumulated rawProps updates or
 * preserves `borderRadii` across view-flattening transitions on Android.
 */
export const PRESS_SURFACE_INSET_PX = {
  framed: 6,
  unframedX: 8,
  unframedY: 2,
} as const;

export const pressSurface = {
  menu: {
    containerPaddingClassName: 'p-1.5',
    insetPx: PRESS_SURFACE_INSET_PX.framed,
    itemRadiusClassName: 'rounded-2xl border-continuous',
    itemRadiusPx: 14.4,
    outerRadiusClassName: 'rounded-4xl border-continuous',
    outerRadiusPx: 20.8,
  },
  panel: {
    containerPaddingClassName: 'p-1.5',
    insetPx: PRESS_SURFACE_INSET_PX.framed,
    itemRadiusClassName: 'rounded-xl border-continuous',
    itemRadiusPx: 11.2,
    outerRadiusClassName: 'rounded-3xl border-continuous',
    outerRadiusPx: 17.6,
  },
  card: {
    containerPaddingClassName: 'p-1.5',
    insetPx: PRESS_SURFACE_INSET_PX.framed,
    itemInsetClassName: 'px-1.5 py-0.5',
    itemRadiusClassName: 'rounded-lg border-continuous',
    itemRadiusPx: 8,
    outerRadiusClassName: 'rounded-2xl border-continuous',
    outerRadiusPx: 14.4,
  },
  list: {
    insetX: PRESS_SURFACE_INSET_PX.unframedX,
    insetY: PRESS_SURFACE_INSET_PX.unframedY,
    itemInsetClassName: 'px-2 py-0.5',
    itemRadiusClassName: 'rounded-xl border-continuous',
    itemRadiusPx: 11.2,
  },
} as const;
