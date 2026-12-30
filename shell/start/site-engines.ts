import { loadEngines } from './engines';

/**
 * Loads the site's engines. The load starts with the page's first module because the engines' manifests then come while
 * the workbench starts.
 */
export const siteEngines = loadEngines(document.baseURI);
