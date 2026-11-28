import * as S from '@radix-ui/react-switch';

export function Switch(props: S.SwitchProps) {
  return (
    <S.Root
      {...props}
      className="relative h-5 w-9 shrink-0 rounded-full bg-[var(--bg-muted)] transition-colors data-[state=checked]:bg-[var(--color-brand-500)] disabled:opacity-50"
    >
      <S.Thumb className="block h-4 w-4 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[18px]" />
    </S.Root>
  );
}
