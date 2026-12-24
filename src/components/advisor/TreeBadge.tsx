import type { Lang } from '../../i18n'
import { treeName } from './advisor-text'

/** The upgrade tree as a small coloured label; each tree has its own colour. */
export function TreeBadge({ tree, lang }: { tree: string; lang: Lang }) {
  return <span className={`tree-badge tree-badge--${tree}`}>{treeName(tree, lang)}</span>
}
