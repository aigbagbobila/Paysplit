import { cn } from '@/lib/utils';

export function Logo({ className, light = false }: { className?: string; light?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span className="relative grid h-7 w-7 place-items-center overflow-hidden rounded-full bg-[#2F9BEF]">
        <span
          aria-hidden="true"
          className="absolute h-[2px] w-7 rotate-[-45deg] rounded-full bg-white"
        />
      </span>
      <span
        className={cn(
          'text-[17px] font-semibold tracking-tight',
          light ? 'text-white' : 'text-slate-900',
        )}
      >
        Paysplit
      </span>
    </span>
  );
}
