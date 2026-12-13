import {
  createSystem,
  defaultConfig,
  defineSlotRecipe,
} from "@chakra-ui/react";
import { radioCardAnatomy, tableAnatomy } from "@chakra-ui/react/anatomy";

// Chakra's colors and radii already are the design system's tokens; only the fonts and the
// tables' look differ.
// Inter sets Latin, Noto Sans JP the Japanese. Both are self-hosted by next/font (app/layout.tsx).
const fonts = {
  value: "var(--font-inter), var(--font-noto-sans-jp), sans-serif",
};

/**
 * The design's tables, as the `panel` variant: a tinted header and rules between rows, inside a
 * rounded Table.ScrollArea. `md` is 接続's spacing, `sm` 明細's.
 */
const table = defineSlotRecipe({
  slots: tableAnatomy.keys(),
  variants: {
    variant: {
      panel: {
        root: { bg: "bg" },
        header: { bg: "bg.subtle" },
        columnHeader: {
          color: "fg.muted",
          fontSize: "xs",
          borderBottomWidth: "1px",
        },
        row: {
          _notLast: { borderBottomWidth: "1px", borderColor: "border.muted" },
          _selected: {
            bg: "bg.muted",
            fontWeight: "semibold",
            // The row's first cell marks it, in the full text colour.
            "& > :first-of-type": {
              color: "fg",
              boxShadow: "inset 3px 0 0 {colors.gray.900}",
            },
          },
        },
        cell: { verticalAlign: "middle" },
      },
    },
    // 明細's dates: muted, until their row is selected.
    mutedFirstColumn: { true: { cell: { _first: { color: "gray.700" } } } },
    // Chakra's own sizes, left as they are; named so the compound variants below can use them.
    size: { sm: {}, md: {} },
  },
  // Chakra's sizes set the line height and the header's padding too; these come after them.
  compoundVariants: [
    {
      variant: "panel",
      size: "sm",
      css: {
        root: { lineHeight: "1.5" },
        columnHeader: { px: "3.5", py: "2.5" },
        cell: { px: "3.5", py: "11px", fontSize: "dense" },
      },
    },
    {
      variant: "panel",
      size: "md",
      css: {
        root: { lineHeight: "1.5" },
        columnHeader: { px: "4", py: "2.5" },
        cell: { px: "4", py: "3.5", fontSize: "sm" },
      },
    },
  ],
});

/**
 * The design's list to pick from, as RadioCard's `row` variant: rows that turn tinted with a blue
 * border when picked, each with a radio drawn as the browser's own.
 */
const radioCard = defineSlotRecipe({
  slots: radioCardAnatomy.keys(),
  variants: {
    variant: {
      row: {
        item: {
          bg: "bg",
          borderWidth: "1px",
          borderRadius: "l3",
          lineHeight: "1.5",
          _checked: { bg: "bg.muted", borderColor: "fg.info" },
        },
        // The design's rows are content-box: 52px inside the borders.
        itemControl: {
          minH: "52px",
          px: "3.5",
          py: "0",
          gap: "3",
          alignItems: "center",
        },
        itemText: {
          fontWeight: "normal",
          _checked: { fontWeight: "semibold" },
        },
        itemIndicator: {
          ...defaultConfig.theme?.recipes?.radiomark?.variants?.variant
            ?.outline,
          boxSize: "18px",
          borderColor: "gray.500",
          color: "gray.900",
          _checked: { borderWidth: "2px", borderColor: "gray.900" },
        },
      },
    },
  },
});

export const system = createSystem(defaultConfig, {
  // The design sets Latin in Inter's static text cut, which is the variable font's default
  // optical size; left automatic, larger text would take the display shapes.
  globalCss: { html: { fontOpticalSizing: "none" } },
  theme: {
    tokens: {
      fonts: { heading: fonts, body: fonts },
      // The design's text between Chakra's xs and sm: 明細's rows and secondary lines.
      fontSizes: { dense: { value: "13px" } },
    },
    semanticTokens: {
      // The design's dark buttons use fg.inverted, not Chakra's white.
      colors: { gray: { contrast: { value: "{colors.fg.inverted}" } } },
    },
    slotRecipes: { table, radioCard },
    recipes: {
      link: { variants: { variant: { plain: { color: "fg.info" } } } },
    },
  },
});
