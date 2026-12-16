import { extendTailwindMerge } from 'tailwind-merge';

const twMerge = extendTailwindMerge<'border-curve'>({
  extend: {
    classGroups: {
      'border-curve': ['border-continuous'],
    },
  },
});

export type ClassValue =
  | ClassValue[]
  | Record<string, boolean | null | undefined>
  | bigint
  | boolean
  | null
  | number
  | string
  | undefined;

function appendClass(value: ClassValue, classes: string[]) {
  if (!value) {
    return;
  }

  if (typeof value === 'string' || typeof value === 'number') {
    classes.push(String(value));
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      appendClass(item, classes);
    }
    return;
  }

  if (typeof value === 'object') {
    for (const [key, enabled] of Object.entries(value)) {
      if (enabled) {
        classes.push(key);
      }
    }
  }
}

/** Merge conditional Tailwind class names with conflict resolution. */
export function cn(...inputs: ClassValue[]): string {
  const classes: string[] = [];
  for (const input of inputs) {
    appendClass(input, classes);
  }
  return twMerge(classes);
}
