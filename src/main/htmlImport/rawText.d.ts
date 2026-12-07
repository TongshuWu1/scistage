/** `import text from './page.js?raw'`: Vite gives the file's text, not its exports. */
declare module '*?raw' {
  const text: string
  export default text
}
