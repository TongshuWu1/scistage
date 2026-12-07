/**
 * The tools SciStage offers to AI apps (spec M1, section 2). The bridge lists these; the app does the work.
 *
 * The list is kept small and stable on purpose: an installed bridge (Claude Desktop keeps its own copy of
 * the .mcpb) may be older than the app. New editing powers arrive as new commands, which `list_commands`
 * reports by itself, not as new tools.
 */

interface ToolDef {
  name: string
  title: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean }
  /** Reads only: MCP clients may run these without asking. */
  readOnly: boolean
}

const slideId = { type: 'string', description: 'The id of a slide, from get_deck.' }

export const TOOLS: ToolDef[] = [
  {
    name: 'get_guide',
    title: 'How SciStage presentations work',
    description: 'Read this first. One page on the canvas, object kinds, theme colors, fonts and what makes a good slide in SciStage.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true
  },
  {
    name: 'get_deck',
    title: 'Presentation overview',
    description: 'The open presentation: title, theme, canvas size, and the list of slides (id, title text, number of objects, whether it has speaker notes).',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true
  },
  {
    name: 'get_slide',
    title: 'One slide',
    description: 'One slide as compact JSON, exactly as stored: background, notes and every object with its id, layout and props.',
    inputSchema: { type: 'object', properties: { slideId }, required: ['slideId'] },
    readOnly: true
  },
  {
    name: 'get_selection',
    title: 'What the user selected',
    description: 'The slide the user is looking at and the ids of the objects they selected, so that "make this bigger" can be understood.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true
  },
  {
    name: 'screenshot_slide',
    title: 'Look at a slide',
    description: 'A PNG picture of a slide, 960 px wide, drawn exactly as the slide show shows it. Look at your result after changing a slide.',
    inputSchema: {
      type: 'object',
      properties: { slideId, step: { type: 'integer', minimum: 0, description: 'Show the slide after this many clicks. Left out: everything showing.' } },
      required: ['slideId']
    },
    readOnly: true
  },
  {
    name: 'check_slide',
    title: 'Check a slide for problems',
    description: 'Problems a person would see: text that does not fit its box, objects off the slide, objects overlapping by accident, text smaller than 24 px, text with too little contrast. Each with the object id.',
    inputSchema: { type: 'object', properties: { slideId }, required: ['slideId'] },
    readOnly: true
  },
  {
    name: 'list_commands',
    title: 'Editing commands',
    description: 'Every command run_commands accepts, with its parameters as JSON Schema and what it does.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true
  },
  {
    name: 'run_commands',
    title: 'Change the presentation',
    description:
      'Run editing commands (see list_commands) as one step the user can undo with Ctrl+Z. All or nothing: if one command fails, nothing changes and the answer says which and why. The answer has each command\'s result (such as new ids) and check_slide problems for the slides that changed. A command can use an id made by an earlier command in the same list by writing "$<n>.<field>", for example "$1.slideId" or "$2.ids.0" (commands counted from 1).',
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'A few words for the undo history and the activity list, such as "Add method overview".', maxLength: 80 },
        commands: {
          type: 'array',
          minItems: 1,
          maxItems: 200,
          items: {
            type: 'object',
            properties: { id: { type: 'string', description: 'A command id such as "objects.add".' }, params: { type: 'object' } },
            required: ['id', 'params']
          }
        }
      },
      required: ['label', 'commands']
    },
    readOnly: false
  },
  {
    name: 'create_presentation',
    title: 'Start a new presentation',
    description: 'Make a new, empty presentation in the user\'s SciStage library and open it. Never overwrites anything. Then build it with run_commands.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 80 },
        theme: { type: 'string', description: 'One of the built-in themes: "Clean Light" (default), "Clean Dark", "Warm Paper", "High Contrast".' }
      },
      required: ['title']
    },
    readOnly: false
  },
  {
    name: 'select',
    title: 'Point at something',
    description: 'Show the user a slide and select objects on it, so they can see what you mean.',
    inputSchema: { type: 'object', properties: { slideId, ids: { type: 'array', items: { type: 'string' } } }, required: ['slideId'] },
    readOnly: false
  }
]

export const TOOL_NAMES = TOOLS.map((t) => t.name)
