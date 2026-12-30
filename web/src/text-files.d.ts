// The demo's sample product is bundled as text: import page from './x.html' with { loader: 'text' }
declare module '*.html' {
  const text: string;
  export default text;
}
declare module '*.css' {
  const text: string;
  export default text;
}
