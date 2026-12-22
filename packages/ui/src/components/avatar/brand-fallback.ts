export function getBrandAvatarFallback(label: string) {
  const initial = getFirstCharacter(label) || 'P';
  const backgroundColor = generateColorFromCharacter(label || initial);

  return {
    backgroundColor,
    textClass: getForegroundClass(backgroundColor),
    initial,
  };
}

function generateColorFromCharacter(value: string) {
  const seed = value.charCodeAt(0);
  const multiplier = 1664525;
  const increment = 1013904223;
  const modulus = 2 ** 32;

  let red = (multiplier * seed + increment) % modulus;
  let green = (multiplier * red + increment) % modulus;
  let blue = (multiplier * green + increment) % modulus;

  red = Math.floor((red / modulus) * 256);
  green = Math.floor((green / modulus) * 256);
  blue = Math.floor((blue / modulus) * 256);

  return `#${[red, green, blue].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

function getFirstCharacter(value: string) {
  for (const character of value) {
    return character;
  }

  return '';
}

function getForegroundClass(backgroundColor: string) {
  const red = Number.parseInt(backgroundColor.slice(1, 3), 16);
  const green = Number.parseInt(backgroundColor.slice(3, 5), 16);
  const blue = Number.parseInt(backgroundColor.slice(5, 7), 16);
  const luminance =
    0.2126 * normalizeColorChannel(red) +
    0.7152 * normalizeColorChannel(green) +
    0.0722 * normalizeColorChannel(blue);

  return luminance > 0.179 ? 'text-constant-black' : 'text-constant-white';
}

function normalizeColorChannel(channel: number) {
  const normalized = channel / 255;
  return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}
