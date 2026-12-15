import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

export function PageHeader({
  title,
  crumbs,
  action,
  description,
}: {
  title: string;
  crumbs?: Array<{ label: string; href?: string }>;
  action?: ReactNode;
  description?: string;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div>
        {crumbs && crumbs.length > 0 ? (
          <nav aria-label="Breadcrumb" className="mb-2 flex flex-wrap items-center gap-1.5 text-xs font-medium">
            {crumbs.map((crumb, index) => (
              <span key={`${crumb.label}-${String(index)}`} className="inline-flex items-center gap-1.5">
                {crumb.href ? (
                  <Link href={crumb.href} className="text-[#3EA6F4] hover:underline">
                    {crumb.label}
                  </Link>
                ) : (
                  <span className="text-slate-500">{crumb.label}</span>
                )}
                {index < crumbs.length - 1 ? (
                  <ChevronRight aria-hidden="true" className="h-3 w-3 text-slate-300" />
                ) : null}
              </span>
            ))}
          </nav>
        ) : null}
        <h1 className="text-[26px] font-medium tracking-[-0.025em] text-slate-900 sm:text-[28px]">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-sm text-slate-500">{description}</p> : null}
      </div>
      {action ? <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div> : null}
    </div>
  );
}
