import { useWindowDimensions } from 'react-native';

/** From this width (a laptop window, a tablet in landscape) the app uses a side rail and several columns. */
export const WIDE_BREAKPOINT = 900;
const THREE_COLUMNS_BREAKPOINT = 1320;
/** Phone-like reading width for one column. */
export const NARROW_CONTENT_WIDTH = 720;
/** Wide screens still stop growing here, so lines and cards stay readable on big monitors. */
export const WIDE_CONTENT_WIDTH = 1440;

export type Layout = {
  width: number;
  wide: boolean;
  /** How many cards fit side by side: 1 on phones, 2 on laptops, 3 on large screens. */
  columns: 1 | 2 | 3;
  maxContentWidth: number;
};

export function useLayout(): Layout {
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_BREAKPOINT;
  return {
    width,
    wide,
    columns: width >= THREE_COLUMNS_BREAKPOINT ? 3 : wide ? 2 : 1,
    maxContentWidth: wide ? WIDE_CONTENT_WIDTH : NARROW_CONTENT_WIDTH,
  };
}

/** Splits a list into rows of `size`, for grids inside SectionList (which has no numColumns). */
export function chunk<T>(items: T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) rows.push(items.slice(i, i + size));
  return rows;
}
