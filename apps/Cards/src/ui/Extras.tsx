import { extraLabel } from '../review/index.ts';
import { Icon } from './Icon.tsx';
import { Markdown } from './Markdown.tsx';
import type { BodyProps } from './screen.tsx';

/** 點選與排序對答案後的補充，一項一塊：名稱自己一行，記憶錨點改成燈泡（D-145、D-184）。翻面與打字的多了喇叭與例句分行，在 screens.tsx。 */
export function Extras({ items, app, sourcePath, className, onFail }: Pick<BodyProps, 'app' | 'onFail'> & { items: readonly string[]; sourcePath: string; className: string }): React.JSX.Element | null {
  if (!items.length) return null;
  return <div className={className + ' ec-answer'}>{items.map((extra, index) => {
    const { label, body } = extraLabel(extra);
    const row = <div className="ec-ex-row"><Markdown app={app} text={body} sourcePath={sourcePath} revealed onFail={(error, path) => { onFail('back', error, path); }} /></div>;
    if (label === '記憶錨點') return <div key={index} className="ec-ex-item is-anchor">
      <span className="ec-bulb" role="img" aria-label="記憶提示"><Icon type="bulb" /></span>
      <div className="ec-ex-body">{row}</div>
    </div>;
    return <div key={index} className="ec-ex-item">
      {label && <div className="ec-ex-label" lang="zh-Hant">{label}：</div>}
      {row}
    </div>;
  })}</div>;
}
