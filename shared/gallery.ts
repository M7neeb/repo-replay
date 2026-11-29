// The projects on the explore page, in groups. Each one has a saved replay, so its card shows at once.

export interface GalleryGroup {
  name: string;
  repos: { owner: string; name: string; what: string }[];
}

export const GALLERY: GalleryGroup[] = [
  {
    name: 'For the web',
    repos: [
      { owner: 'facebook', name: 'react', what: 'UI library' },
      { owner: 'vuejs', name: 'core', what: 'Vue 3' },
      { owner: 'sveltejs', name: 'svelte', what: 'UI compiler' },
      { owner: 'angular', name: 'angular', what: 'App framework' },
      { owner: 'vercel', name: 'next.js', what: 'React framework' },
      { owner: 'vitejs', name: 'vite', what: 'Build tool' },
      { owner: 'tailwindlabs', name: 'tailwindcss', what: 'CSS framework' },
    ],
  },
  {
    name: 'Languages and runtimes',
    repos: [
      { owner: 'python', name: 'cpython', what: 'Python' },
      { owner: 'rust-lang', name: 'rust', what: 'Rust' },
      { owner: 'golang', name: 'go', what: 'Go' },
      { owner: 'microsoft', name: 'TypeScript', what: 'TypeScript' },
      { owner: 'nodejs', name: 'node', what: 'Node.js' },
      { owner: 'denoland', name: 'deno', what: 'JavaScript runtime' },
      { owner: 'oven-sh', name: 'bun', what: 'JavaScript runtime' },
    ],
  },
  {
    name: 'AI',
    repos: [
      { owner: 'pytorch', name: 'pytorch', what: 'Machine learning' },
      { owner: 'huggingface', name: 'transformers', what: 'Models' },
      { owner: 'ollama', name: 'ollama', what: 'Run models locally' },
      { owner: 'ggml-org', name: 'llama.cpp', what: 'Models in C++' },
    ],
  },
  {
    name: 'Tools and systems',
    repos: [
      { owner: 'torvalds', name: 'linux', what: 'Kernel' },
      { owner: 'git', name: 'git', what: 'Version control' },
      { owner: 'microsoft', name: 'vscode', what: 'Editor' },
      { owner: 'neovim', name: 'neovim', what: 'Editor' },
      { owner: 'kubernetes', name: 'kubernetes', what: 'Containers' },
      { owner: 'redis', name: 'redis', what: 'Database' },
      { owner: 'postgres', name: 'postgres', what: 'Database' },
    ],
  },
];
