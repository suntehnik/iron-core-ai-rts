import { AsyncLocalStorage } from 'node:async_hooks';
import { Lang, setLanguageResolver } from '../shared/i18n';

/**
 * One server speaks to every player in their own language. t() asks for the language of the current
 * call context, and the context follows an agent's request through its awaits.
 */
const context = new AsyncLocalStorage<Lang>();
setLanguageResolver(() => context.getStore());

export function withLanguage<T>(lang: Lang, fn: () => T): T {
  return context.run(lang, fn);
}
