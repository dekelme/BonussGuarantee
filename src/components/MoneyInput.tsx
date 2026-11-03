import { useEffect, useState, type ComponentProps } from 'react';

/** Currency form values stay numeric; grouping is a presentation concern only. */
export function MoneyInput({
  value,
  defaultValue,
  onValueChange,
  onRawChange,
  showZero = false,
  ...props
}: Omit<ComponentProps<'input'>, 'type' | 'value' | 'defaultValue' | 'onChange'> & {
  value?: number;
  defaultValue?: number;
  onValueChange?: (value: number) => void;
  onRawChange?: (value: string) => void;
  showZero?: boolean;
}) {
  const [internal, setInternal] = useState(
    value !== undefined
      ? value === 0 && !showZero
        ? ''
        : String(value)
      : defaultValue !== undefined
        ? String(defaultValue)
        : '',
  );
  useEffect(() => {
    if (value !== undefined)
      setInternal((current) =>
        Number(current) === value && (current !== '' || !showZero)
          ? current
          : value === 0 && !showZero
            ? ''
            : String(value),
      );
  }, [value, showZero]);
  const raw = internal;
  const parts = raw.split('.');
  const display =
    parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (parts.length > 1 ? `.${parts[1]}` : '');
  return (
    <input
      {...props}
      type="text"
      inputMode="decimal"
      dir="ltr"
      value={display}
      pattern="[0-9,]+(\.[0-9]{1,2})?"
      onChange={(e) => {
        const next = e.target.value.replaceAll(',', '');
        if (!/^\d*(\.\d{0,2})?$/.test(next)) return;
        setInternal(next);
        onValueChange?.(Number(next));
        onRawChange?.(next);
      }}
    />
  );
}
