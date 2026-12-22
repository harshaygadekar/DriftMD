export interface WorkspaceFile {
  id: string;
  name: string;
  linkedSource?: string;
  wordCount: number;
}

export interface InlineSegment {
  type: 'text' | 'code';
  value: string;
}

export interface ArrowTableRow {
  token: string;
  meaning: string;
}

export interface SettledDocPlaceholder {
  title: string;
  sectionHeading: string;
  subsectionHeading: string;
  proseSegments: InlineSegment[];
  codeBlock: {
    language: string;
    code: string;
    caption: string;
  };
  arrowTable: {
    columns: readonly [string, string];
    rows: ArrowTableRow[];
  };
}

export const WORKSPACE_NAME = 'practice-problems';

export const WORKSPACE_FILES: WorkspaceFile[] = [
  {
    id: 'patterns',
    name: 'patterns.md',
    linkedSource: 'patterns.js',
    wordCount: 248,
  },
  {
    id: 'object-iteration',
    name: 'object-iteration.md',
    wordCount: 164,
  },
  {
    id: 'class-static-inheritance',
    name: 'class-static-inheritance.md',
    wordCount: 312,
  },
  {
    id: 'array-object',
    name: 'array-object.md',
    wordCount: 190,
  },
];

export const SETTLED_DOC: SettledDocPlaceholder = {
  title: 'String Patterns & Input Cleaning',
  sectionHeading: 'Layer 1: String Cleaning, Transformation & Extraction',
  subsectionHeading: 'A. Removing unnecessary spaces',
  proseSegments: [
    { type: 'text', value: 'use ' },
    { type: 'code', value: 'str.trim()' },
    { type: 'text', value: ' which turns ' },
    { type: 'code', value: '" Rahul sharma"' },
    { type: 'text', value: ' to ' },
    { type: 'code', value: '"Rahul sharma"' },
    { type: 'text', value: '.' },
  ],
  codeBlock: {
    language: 'js',
    code: 'str.trim().replace(/\\s+/g, " ")',
    caption: 'Collapse repeated internal whitespace after trimming leading and trailing spaces.',
  },
  arrowTable: {
    columns: ['Token', 'Meaning'],
    rows: [
      { token: '//', meaning: 'defines a regex' },
      { token: '\\s', meaning: 'matches any whitespace character' },
      { token: '+', meaning: 'matches one or more consecutive occurrences' },
      { token: 'g', meaning: 'global flag to replace all matches in the string' },
    ],
  },
};

export const ACTIVE_RAW_BLOCK_TEXT = `2. validate -> check user input before saving
methods: Regex + .test(), .match(), .trim()
/*
  emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/
  return emailPattern.test(rawEmail.trim())
*/`;

export const RAW_JS_SOURCE_LINES: readonly string[] = [
  '/*',
  'Layer 1: String cleaning, transformation & extraction',
  '',
  'A. Removing unnecessary spaces',
  'use str.trim() which turns " Rahul sharma" to "Rahul sharma".',
  '.trim().replace(/\\s+/g, " ")',
  '',
  '// -> defines a regex',
  '\\s -> matches any whitespace character',
  '+ -> matches one or more consecutive occurrences',
  'g -> global flag to replace all matches in the string',
  '*/',
  '',
  'export function normalizeName(rawName) {',
  '  return rawName.trim().replace(/\\s+/g, " ");',
  '}',
  '',
  '/*',
  '2. validate -> check user input before saving',
  'methods: Regex + .test(), .match(), .trim()',
  '*/',
  '',
  'export function isValidEmail(rawEmail) {',
  '  const emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;',
  '  return emailPattern.test(rawEmail.trim());',
  '}',
];

export const RAW_MARKDOWN_CONTENT = `# String Patterns & Input Cleaning

## Layer 1: String Cleaning, Transformation & Extraction

### A. Removing unnecessary spaces

use \`str.trim()\` which turns \`" Rahul sharma"\` to \`"Rahul sharma"\`.

\`\`\`js
str.trim().replace(/\\s+/g, " ")
\`\`\`

| Token | Meaning |
| :--- | :--- |
| \`//\` | defines a regex |
| \`\\s\` | matches any whitespace character |
| \`+\` | matches one or more consecutive occurrences |
| \`g\` | global flag to replace all matches in the string |

2. validate -> check user input before saving
methods: Regex + .test(), .match(), .trim()
/*
  emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/
  return emailPattern.test(rawEmail.trim())
*/
`;
