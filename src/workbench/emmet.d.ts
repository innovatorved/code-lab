/**
 * Ambient TypeScript module declaration for `emmet` (v2.x), whose `package.json#exports`
 * does not expose a `"types"` condition under `moduleResolution: "bundler"`.
 */
declare module 'emmet' {
  export type SyntaxType = 'markup' | 'stylesheet';
  export type FieldOutput = (
    index: number,
    placeholder: string,
    offset?: number,
    line?: number,
    column?: number
  ) => string;
  export type TextOutput = (
    text: string,
    offset?: number,
    line?: number,
    column?: number
  ) => string;

  export interface Cache {
    stylesheetSnippets?: unknown[];
    markupSnippets?: Record<string, unknown>;
  }

  export interface Options {
    'output.indent'?: string;
    'output.field'?: FieldOutput;
    'output.text'?: TextOutput;
    'output.selfClosingStyle'?: 'html' | 'xml' | 'xhtml';
    'markup.attributes'?: Record<string, string>;
    'jsx.enabled'?: boolean;
    'stylesheet.strictMatch'?: boolean;
    [key: string]: unknown;
  }

  export interface UserConfig {
    type?: SyntaxType;
    syntax?: string;
    options?: Partial<Options>;
    variables?: Record<string, string>;
    snippets?: Record<string, string>;
    cache?: Cache;
    maxRepeat?: number;
  }

  export interface ExtractOptions {
    lookAhead?: boolean;
    type?: SyntaxType;
    prefix?: string;
  }

  export interface ExtractedAbbreviation {
    abbreviation: string;
    location: number;
    start: number;
    end: number;
  }

  export function extract(
    line: string,
    pos?: number,
    options?: ExtractOptions
  ): ExtractedAbbreviation | undefined;

  export default function expandAbbreviation(abbr: string, config?: UserConfig): string;
}
