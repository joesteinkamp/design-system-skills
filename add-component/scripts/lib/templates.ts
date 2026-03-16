import type { ComponentCategory, VariantDefinition } from "./types.js";

export function generateComponentTsx(
  name: string,
  category: ComponentCategory,
  variants: VariantDefinition[]
): string {
  const kebabName = name.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();

  const propsFields = variants
    .map((v) => `  ${v.name}?: ${v.values.map((val) => `"${val}"`).join(" | ")};`)
    .join("\n");

  const cvaVariants = variants
    .map((v) => {
      const entries = v.values
        .map((val) => `        ${val}: "${kebabName}--${v.name}-${val}",`)
        .join("\n");
      return `      ${v.name}: {\n${entries}\n      },`;
    })
    .join("\n");

  const defaultVariants = variants
    .map((v) => `      ${v.name}: "${v.values[0]}",`)
    .join("\n");

  const variantBlock =
    variants.length > 0
      ? `  variants: {
${cvaVariants}
    },
    defaultVariants: {
${defaultVariants}
    },`
      : "";

  const propsBlock =
    variants.length > 0
      ? `\nexport interface ${name}Props extends React.HTMLAttributes<HTMLDivElement> {\n${propsFields}\n}\n`
      : `\nexport interface ${name}Props extends React.HTMLAttributes<HTMLDivElement> {}\n`;

  const variantProps =
    variants.length > 0
      ? variants.map((v) => `${v.name}`).join(", ")
      : "";

  const destructure =
    variantProps.length > 0
      ? `{ className, ${variantProps}, ...props }`
      : "{ className, ...props }";

  const cvaCall =
    variantProps.length > 0
      ? `${name.charAt(0).toLowerCase() + name.slice(1)}Variants({ ${variantProps} })`
      : `${name.charAt(0).toLowerCase() + name.slice(1)}Variants({})`;

  return `import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

const ${name.charAt(0).toLowerCase() + name.slice(1)}Variants = cva(
  "${kebabName}",
  {${variantBlock}
  }
);

${propsBlock.trimStart()}
export const ${name} = React.forwardRef<HTMLDivElement, ${name}Props>(
  (${destructure}, ref) => {
    return (
      <div
        ref={ref}
        className={${cvaCall}}
        {...props}
      />
    );
  }
);

${name}.displayName = "${name}";
`;
}

export function generateTestTsx(name: string, testFramework: "vitest" | "jest" = "vitest"): string {
  const importLine = testFramework === "vitest"
    ? `import { describe, it, expect } from "vitest";`
    : `// Using Jest globals`;

  return `${importLine}
import { render, screen } from "@testing-library/react";
import { ${name} } from "./${name}";

describe("${name}", () => {
  it("renders without crashing", () => {
    render(<${name} data-testid="${name.toLowerCase()}" />);
    expect(screen.getByTestId("${name.toLowerCase()}")).toBeInTheDocument();
  });
});
`;
}

export function generateStoryTsx(
  name: string,
  variants: VariantDefinition[]
): string {
  const argTypes = variants
    .map(
      (v) =>
        `    ${v.name}: {\n      control: "select",\n      options: [${v.values.map((val) => `"${val}"`).join(", ")}],\n    },`
    )
    .join("\n");

  const argTypesBlock =
    variants.length > 0
      ? `\n  argTypes: {\n${argTypes}\n  },`
      : "";

  const variantStories = variants.flatMap((v) =>
    v.values.map((val) => {
      const storyName = `${val.charAt(0).toUpperCase()}${val.slice(1)}${v.name.charAt(0).toUpperCase()}${v.name.slice(1)}`;
      return `\nexport const ${storyName}: Story = {\n  args: {\n    ${v.name}: "${val}",\n  },\n};`;
    })
  );

  return `import type { Meta, StoryObj } from "@storybook/react";
import { ${name} } from "./${name}";

const meta: Meta<typeof ${name}> = {
  title: "Components/${name}",
  component: ${name},${argTypesBlock}
};

export default meta;
type Story = StoryObj<typeof ${name}>;

export const Default: Story = {
  args: {},
};
${variantStories.join("\n")}
`;
}

export function generateFigmaBindingTsx(name: string): string {
  return `import figma from "@figma/code-connect";
import { ${name} } from "./${name}";

figma.connect(${name}, "FIGMA_NODE_URL", {
  props: {},
  example: () => <${name} />,
});
`;
}

export function generateComponentTokens(
  name: string,
  category: ComponentCategory
): object {
  const kebabName = name
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .toLowerCase();

  return {
    [kebabName]: {
      background: {
        value: `{color.${category}.background}`,
        type: "color",
      },
      foreground: {
        value: `{color.${category}.foreground}`,
        type: "color",
      },
      border: {
        value: `{color.${category}.border}`,
        type: "color",
      },
      "border-radius": {
        value: `{radii.${category}.default}`,
        type: "borderRadius",
      },
      padding: {
        value: `{spacing.${category}.default}`,
        type: "spacing",
      },
    },
  };
}
