import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { referralName, type ReferralPerson } from '../referralModel';
import { ReferralDialog } from './ReferralDialog';

type DiagramNode = { person: ReferralPerson; children: DiagramNode[]; descendants: number };

function buildDiagram(person: ReferralPerson, index: ReadonlyMap<string, ReferralPerson[]>): DiagramNode {
  const root: DiagramNode = { person, children: [], descendants: 0 };
  const seen = new Set([person.fiscalCode]);
  const pending = [root];
  const traversed: DiagramNode[] = [];
  while (pending.length) {
    const node = pending.pop()!;
    traversed.push(node);
    for (const child of index.get(node.person.fiscalCode) ?? []) {
      if (seen.has(child.fiscalCode)) continue;
      seen.add(child.fiscalCode);
      const branch: DiagramNode = { person: child, children: [], descendants: 0 };
      node.children.push(branch);
      pending.push(branch);
    }
  }
  for (const node of traversed.reverse()) {
    node.descendants = node.children.reduce((sum, child) => sum + 1 + child.descendants, 0);
  }
  return root;
}

function descendantLabel(count: number) {
  return count === 1 ? '1 discendente' : `${count} discendenti`;
}

export default function ReferralDiagram({ root, index, onClose }: {
  root: ReferralPerson; index: ReadonlyMap<string, ReferralPerson[]>; onClose: () => void;
}) {
  const diagram = useMemo(() => buildDiagram(root, index), [root, index]);
  const direct = diagram.children.length;
  const indirect = diagram.descendants - direct;
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const view = viewport.current;
      if (view) view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return <ReferralDialog title={`Diagramma referral · ${referralName(root)}`} onClose={onClose} wide>
    <div className="referral-graph-summary">
      <strong>{descendantLabel(diagram.descendants)}</strong>
      <span>{direct} {direct === 1 ? 'diretto' : 'diretti'} · {indirect} {indirect === 1 ? 'indiretto' : 'indiretti'}</span>
    </div>
    <div ref={viewport} className="referral-graph-viewport" role="region" aria-label="Diramazioni referral" tabIndex={0}>
      <div className="referral-graph-canvas">
        <DiagramBranch node={diagram} depth={0} />
      </div>
    </div>
  </ReferralDialog>;
}

function DiagramBranch({ node, depth }: { node: DiagramNode; depth: number }) {
  const [expanded, setExpanded] = useState(depth < 2);
  const title = <><strong>{referralName(node.person)}</strong><small>{descendantLabel(node.descendants)}</small></>;
  return <div className="referral-graph-branch">
    {node.children.length > 0
      ? <button type="button" className="referral-graph-node" data-root={depth === 0} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        {title}{expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
      </button>
      : <div className="referral-graph-node" data-root={depth === 0}>{title}</div>}
    {expanded && node.children.length > 0 && <ul className="referral-graph-children">
      {node.children.map(child => <li key={child.person.fiscalCode}><DiagramBranch node={child} depth={depth + 1} /></li>)}
    </ul>}
  </div>;
}
