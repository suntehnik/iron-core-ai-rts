/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** address of the game server when the page is not served by it, e.g. https://game.example.com */
  readonly VITE_SERVER_URL?: string;
}
