import { readFile } from "node:fs/promises";
import type { ComponentInfo, ExplainQuery, PropSummary, VariantSummary } from "./types.js";

export interface MachineSpec {
  schema_version: string;
  components: MachineSpecComponent[];
}

export interface MachineSpecComponent {
  name: string;
  file_path?: string;
  props: Array<{ name: string; type: string; required: boolean; description?: string }>;
  variants: Array<{ name: string; values: string[] }>;
  status?: string;
  description?: string;
}

export interface ComponentEntry {
  name: string;
  aliases?: string[];
  status?: string;
}

export async function loadMachineSpec(filePath: string): Promise<MachineSpec> {
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw) as MachineSpec;
}

export async function loadComponentManifest(filePath: string): Promise<ComponentEntry[]> {
  const raw = await readFile(filePath, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  if (Array.isArray(parsed)) {
    return parsed as ComponentEntry[];
  }
  if (typeof parsed === "object" && parsed !== null && "components" in parsed) {
    return (parsed as { components: ComponentEntry[] }).components;
  }
  return [];
}

export function findComponent(
  name: string,
  spec: MachineSpec,
  manifest: ComponentEntry[]
): ComponentInfo | null {
  const lowerName = name.toLowerCase();

  const specComponent = spec.components.find(
    (c) => c.name.toLowerCase() === lowerName
  );
  if (specComponent) {
    return toComponentInfo(specComponent);
  }

  const manifestEntry = manifest.find(
    (entry) =>
      entry.name.toLowerCase() === lowerName ||
      (entry.aliases ?? []).some((alias) => alias.toLowerCase() === lowerName)
  );

  if (manifestEntry) {
    const specByManifest = spec.components.find(
      (c) => c.name.toLowerCase() === manifestEntry.name.toLowerCase()
    );
    if (specByManifest) {
      return toComponentInfo(specByManifest);
    }
    return {
      name: manifestEntry.name,
      props: [],
      variants: [],
      status: manifestEntry.status
    };
  }

  return null;
}

function toComponentInfo(component: MachineSpecComponent): ComponentInfo {
  const props: PropSummary[] = component.props.map((p) => ({
    name: p.name,
    type: p.type,
    required: p.required,
    description: p.description
  }));

  const variants: VariantSummary[] = component.variants.map((v) => ({
    name: v.name,
    values: v.values
  }));

  return {
    name: component.name,
    props,
    variants,
    status: component.status,
    description: component.description
  };
}

export function explainComponent(component: ComponentInfo): string {
  const lines: string[] = [];

  lines.push(`## ${component.name}`);
  lines.push("");

  if (component.description) {
    lines.push(component.description);
    lines.push("");
  }

  if (component.status) {
    lines.push(`**Status:** ${component.status}`);
    lines.push("");
  }

  if (component.props.length > 0) {
    lines.push("### Props");
    lines.push("");
    for (const prop of component.props) {
      const requiredTag = prop.required ? " (required)" : " (optional)";
      const desc = prop.description ? ` - ${prop.description}` : "";
      lines.push(`- \`${prop.name}\`: \`${prop.type}\`${requiredTag}${desc}`);
    }
    lines.push("");
  }

  if (component.variants.length > 0) {
    lines.push("### Variants");
    lines.push("");
    for (const variant of component.variants) {
      lines.push(`- \`${variant.name}\`: ${variant.values.map((v) => `\`${v}\``).join(", ")}`);
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}

const CONVENTION_KNOWLEDGE: Record<string, { explanation: string; conventions: string[] }> = {
  "cva": {
    explanation:
      "CVA (Class Variance Authority) is a utility for managing component variant styles. " +
      "It allows you to define a base set of styles and then declare named variants with their " +
      "possible values. Each variant maps to specific class names. CVA generates a function that " +
      "accepts variant props and returns the correct combined class string. This pattern keeps " +
      "styling declarative, type-safe, and co-located with the component definition.",
    conventions: [
      "Define variants as a record of variant-name to value-map",
      "Use defaultVariants to set sensible defaults",
      "Compose with Tailwind CSS utility classes",
      "Export the variant type for consumer type safety"
    ]
  },
  "radix": {
    explanation:
      "Radix UI provides unstyled, accessible primitives for building design system components. " +
      "Components like Dialog, Popover, Select, and Tooltip ship with correct ARIA attributes, " +
      "keyboard navigation, and focus management out of the box. The convention is to wrap Radix " +
      "primitives with your own styled components, applying design tokens and CVA variants on top.",
    conventions: [
      "Wrap Radix primitives rather than re-implementing accessibility",
      "Use the compound component pattern (e.g. Dialog.Root, Dialog.Trigger, Dialog.Content)",
      "Apply design tokens for consistent theming",
      "Forward refs to the underlying Radix element"
    ]
  },
  "token-tiers": {
    explanation:
      "Design token tiers organize tokens into layers of abstraction. " +
      "Tier 1 (global/primitive) tokens define raw values like colors and spacing scales. " +
      "Tier 2 (alias/semantic) tokens reference tier 1 tokens and assign meaning (e.g. " +
      "color-primary references blue-500). Tier 3 (component) tokens reference tier 2 tokens " +
      "and are scoped to specific components (e.g. button-bg references color-primary). " +
      "This tiered approach enables theming, consistency, and maintainability.",
    conventions: [
      "Never use raw values in components; always reference tokens",
      "Tier 1 tokens are global primitives (color scales, spacing units)",
      "Tier 2 tokens are semantic aliases (color-primary, spacing-md)",
      "Tier 3 tokens are component-scoped (button-padding, card-radius)",
      "Theme switching only changes tier 1 and tier 2 mappings"
    ]
  },
  "compound-components": {
    explanation:
      "The compound component pattern splits a complex component into multiple sub-components " +
      "that share implicit state. A parent component provides context, and child components " +
      "consume it. This gives consumers fine-grained control over composition and layout while " +
      "keeping the internal state management centralized. Examples include Tabs (Tabs.Root, " +
      "Tabs.List, Tabs.Trigger, Tabs.Content) and Accordion.",
    conventions: [
      "Use React context to share state between parent and children",
      "Export sub-components as properties of the parent (e.g. Tabs.List)",
      "Each sub-component handles its own rendering and accessibility",
      "Provide sensible defaults so minimal usage is concise"
    ]
  },
  "naming": {
    explanation:
      "Design system naming conventions ensure predictable APIs across components. " +
      "Props use camelCase. Variant names should be descriptive and consistent across components " +
      "(e.g. size, variant, color). Token names follow a tier prefix pattern " +
      "(e.g. color-primary-500, spacing-md). File names match component names in PascalCase.",
    conventions: [
      "Props: camelCase (e.g. isDisabled, onClick)",
      "Variants: consistent names across components (size, variant, color)",
      "Tokens: kebab-case with tier prefix (color-primary-500)",
      "Files: PascalCase matching component name (Button.tsx)"
    ]
  },
  "accessibility": {
    explanation:
      "Accessibility (a11y) in a design system ensures all components are usable by people with " +
      "disabilities. Components should use semantic HTML elements, provide proper ARIA attributes, " +
      "support keyboard navigation, and maintain sufficient color contrast. The design system enforces " +
      "WCAG 2.1 AA compliance as a minimum standard, with AAA recommended for critical interactive elements.",
    conventions: [
      "Use semantic HTML elements (button, nav, main) over generic div/span",
      "All interactive elements must be keyboard-navigable (Tab, Enter, Escape)",
      "Provide ARIA labels for elements without visible text",
      "Maintain minimum 4.5:1 contrast ratio for normal text (WCAG AA)",
      "Never rely on color alone to convey information",
      "Focus indicators must be visible and have 3:1 contrast against adjacent colors"
    ]
  },
  "dark-mode": {
    explanation:
      "Dark mode is implemented through the token tier system. Primitive tokens define both light " +
      "and dark palette values. Semantic tokens reference different primitives based on the active " +
      "color scheme. Component tokens remain unchanged because they reference semantic tokens. " +
      "This architecture means adding dark mode support requires no component code changes — only " +
      "semantic token remapping.",
    conventions: [
      "Never hardcode color values in components; always use semantic tokens",
      "Define dark-mode primitives alongside light-mode primitives in tier 1",
      "Semantic tokens switch references via a theme context or CSS custom properties",
      "Test all components in both modes; contrast requirements apply to both",
      "Elevation and shadow tokens may invert or reduce in dark mode"
    ]
  },
  "responsive": {
    explanation:
      "Responsive design in the system uses a mobile-first breakpoint scale and fluid spacing tokens. " +
      "Breakpoints are defined as design tokens (not magic numbers) and components use them via " +
      "container queries or media queries. The spacing scale is built on a base unit (typically 4px or 8px) " +
      "to maintain vertical rhythm across viewport sizes.",
    conventions: [
      "Use the defined breakpoint tokens: sm (640px), md (768px), lg (1024px), xl (1280px)",
      "Design mobile-first: base styles for smallest viewport, layer up with min-width queries",
      "Prefer container queries over media queries for component-level responsiveness",
      "Spacing tokens use a consistent base unit (4px grid)",
      "Typography scales fluidly between defined min and max sizes using clamp()"
    ]
  },
  "motion": {
    explanation:
      "Motion tokens define consistent animation timing, easing, and duration across the design system. " +
      "Animations serve functional purposes: providing feedback, guiding attention, and indicating state " +
      "changes. The system respects prefers-reduced-motion by providing a reduced or removed animation " +
      "alternative for every animated component.",
    conventions: [
      "Define duration tokens: fast (100ms), normal (200ms), slow (300ms), deliberate (500ms)",
      "Define easing tokens: ease-in, ease-out, ease-in-out, spring",
      "Always respect prefers-reduced-motion: disable or simplify animations",
      "Use motion for state transitions, not decoration",
      "Entry/exit animations should be asymmetric (enter slower, exit faster)"
    ]
  },
  "z-index": {
    explanation:
      "Z-index management uses a token scale to prevent stacking context conflicts. Rather than " +
      "arbitrary z-index values scattered across components, the system defines semantic z-index " +
      "tokens that correspond to UI layers. Components reference these tokens instead of raw numbers.",
    conventions: [
      "Z-index tokens: base (0), dropdown (100), sticky (200), overlay (300), modal (400), popover (500), toast (600)",
      "Never use arbitrary z-index values in components",
      "Create new stacking contexts intentionally with isolation: isolate",
      "Tooltips and popovers use the popover layer; dialogs use the modal layer",
      "Toast notifications always render at the highest layer"
    ]
  },
  "spacing": {
    explanation:
      "The spacing scale is built on a consistent base unit to maintain visual rhythm and alignment. " +
      "Spacing tokens define the gaps between elements, padding within containers, and margins around " +
      "sections. Using the token scale instead of arbitrary pixel values ensures consistency across " +
      "all components and layouts.",
    conventions: [
      "Base unit: 4px. Scale: 0 (0px), 1 (4px), 2 (8px), 3 (12px), 4 (16px), 6 (24px), 8 (32px), 12 (48px), 16 (64px)",
      "Use spacing tokens for all padding, margin, and gap properties",
      "Prefer gap (flexbox/grid) over margin for spacing between sibling elements",
      "Component internal padding uses component-tier tokens referencing the spacing scale",
      "Layout spacing between sections uses larger scale values (8+)"
    ]
  },
  "iconography": {
    explanation:
      "Icons in the design system are delivered as React components wrapping inline SVGs. This approach " +
      "enables tree-shaking, prop-based sizing and coloring, and TypeScript autocompletion. Icons use " +
      "currentColor to inherit text color from their parent, making them automatically theme-aware.",
    conventions: [
      "Icons are React components, not img tags or icon fonts",
      "Use currentColor for stroke/fill so icons inherit parent text color",
      "Standard sizes: sm (16px), md (20px), lg (24px), xl (32px)",
      "Icons must include an accessible title or aria-hidden=\"true\" if decorative",
      "Maintain consistent stroke width (1.5px at 24px reference size)"
    ]
  }
};

export function explainConvention(subject: string): string {
  const lowerSubject = subject.toLowerCase().replace(/\s+/g, "-");
  const entry = CONVENTION_KNOWLEDGE[lowerSubject];

  if (entry) {
    const conventionLines = entry.conventions.map((c) => `- ${c}`).join("\n");
    return `${entry.explanation}\n\n**Key conventions:**\n${conventionLines}`;
  }

  return (
    `No built-in knowledge found for convention "${subject}". ` +
    `Available conventions: ${Object.keys(CONVENTION_KNOWLEDGE).join(", ")}.`
  );
}

export function getConventionNames(subject: string): string[] {
  const lowerSubject = subject.toLowerCase().replace(/\s+/g, "-");
  const entry = CONVENTION_KNOWLEDGE[lowerSubject];
  return entry ? entry.conventions : [];
}

export function listComponents(spec: MachineSpec): string {
  if (spec.components.length === 0) {
    return "No components found in the machine spec.";
  }

  const lines: string[] = [];
  lines.push("## Available Components");
  lines.push("");

  for (const component of spec.components) {
    const status = component.status ? ` [${component.status}]` : "";
    lines.push(`- **${component.name}**${status}`);
  }

  return lines.join("\n");
}

export function parseQuery(queryStr: string): ExplainQuery {
  const trimmed = queryStr.trim();
  const spaceIndex = trimmed.indexOf(" ");

  if (spaceIndex === -1) {
    return { kind: "general", subject: trimmed };
  }

  const kindCandidate = trimmed.slice(0, spaceIndex).toLowerCase();
  const subject = trimmed.slice(spaceIndex + 1).trim();

  if (
    kindCandidate === "component" ||
    kindCandidate === "convention" ||
    kindCandidate === "token" ||
    kindCandidate === "general"
  ) {
    return { kind: kindCandidate, subject };
  }

  return { kind: "general", subject: trimmed };
}
