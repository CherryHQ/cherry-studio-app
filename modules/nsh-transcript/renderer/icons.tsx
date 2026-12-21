import { Canvas, Path2D } from 'nsh';

// Draw the same 24-point outline vocabulary as the chat toolbar, without mounting a React view.
const outlines = {
  copy: 'M10 8H19Q21 8 21 10V19Q21 21 19 21H10Q8 21 8 19V10Q8 8 10 8ZM15 5V4Q15 2 13 2H4Q2 2 2 4V13Q2 15 4 15H5',
  retry: 'M3 10A9 9 0 1 1 5.1 18M3 4V10H9',
  more: 'M4 12h.1M12 12h.1M20 12h.1',
  previous: 'M14.5 5.5L8 12L14.5 18.5',
  next: 'M9.5 5.5L16 12L9.5 18.5',
  expand: 'M5.5 9L12 15.5L18.5 9',
  collapse: 'M5.5 15L12 8.5L18.5 15',
  bottom: 'M12 4V20M5 13L12 20L19 13',
  image:
    'M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3ZM21 14L16 9L5 21M10 8A2 2 0 1 1 6 8A2 2 0 1 1 10 8',
  file: 'M6 2H14L20 8V20Q20 22 18 22H6Q4 22 4 20V4Q4 2 6 2ZM14 2V8H20M8 13H16M8 17H13',
};

export type IconName = keyof typeof outlines;

export function Icon(props: { name: IconName; color: string }) {
  return (
    <Canvas
      class="size-5"
      draw={(cx, { width }) => {
        cx.scale(width / 24, width / 24);
        cx.lineCap = 'round';
        cx.lineJoin = 'round';
        cx.lineWidth = props.name === 'more' ? 3.5 : 1.9;
        cx.strokeStyle = props.color;
        cx.stroke(new Path2D(outlines[props.name]));
      }}
    />
  );
}
