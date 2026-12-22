import { Canvas, Path2D } from 'nsh';

// Lucide outlines (ISC), in the same 24-unit viewBox as the app-icons glyphs.
const outlines = {
  copy: 'M10 8H20Q22 8 22 10V20Q22 22 20 22H10Q8 22 8 20V10Q8 8 10 8ZM4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2',
  check: 'M20 6 9 17l-5-5',
  retry: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  at: 'M16 12a4 4 0 1 0-8 0a4 4 0 1 0 8 0M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8',
  fork: 'M16 3h5v5M8 3H3v5M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3M15 9l6-6',
  volume:
    'M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298zM16 9a5 5 0 0 1 0 6M19.364 18.364a9 9 0 0 0 0-12.728',
  stop: 'M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3Z',
  spinner: 'M21 12A9 9 0 1 1 12 3',
  translate: 'M5 8l6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6',
  edit: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4',
  share: 'M12 2v13M16 6l-4-4-4 4M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8',
  info: 'M22 12a10 10 0 1 0-20 0a10 10 0 1 0 20 0M12 16v-4M12 8h.01',
  next: 'M9.5 5.5L16 12L9.5 18.5',
  expand: 'M5.5 9L12 15.5L18.5 9',
  collapse: 'M5.5 15L12 8.5L18.5 15',
  bottom: 'M12 4V20M5 13L12 20L19 13',
  image:
    'M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3ZM21 14L16 9L5 21M10 8A2 2 0 1 1 6 8A2 2 0 1 1 10 8',
  file: 'M6 2H14L20 8V20Q20 22 18 22H6Q4 22 4 20V4Q4 2 6 2ZM14 2V8H20M8 13H16M8 17H13',
};

export type IconName = keyof typeof outlines;

export function Icon(props: { name: IconName; color: string; size?: number }) {
  return (
    <Canvas
      class={props.name === 'spinner' ? 'animate-spin' : ''}
      style={{ width: props.size ?? 20, height: props.size ?? 20 }}
      draw={(cx, { width }) => {
        cx.scale(width / 24, width / 24);
        cx.lineCap = 'round';
        cx.lineJoin = 'round';
        cx.lineWidth = props.name === 'more' ? 4 : 2;
        cx.strokeStyle = props.color;
        cx.stroke(new Path2D(outlines[props.name]));
      }}
    />
  );
}
