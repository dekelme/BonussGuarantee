import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { searchTerms, matchesSearchText } from '../lib/search-text';

type OptionProps = ComponentProps<'option'> & { 'data-search'?: string };
type SearchableSelectProps = {
  label: string;
  children: ReactNode;
  value?: string | number;
  defaultValue?: string | number;
  onValueChange?: (value: string) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  id?: string;
};

function optionText(node: ReactNode): string {
  return Children.toArray(node)
    .map((part) =>
      isValidElement<{ children?: ReactNode }>(part)
        ? optionText(part.props.children)
        : String(part),
    )
    .join('');
}

function scrollingParent(anchor: HTMLElement) {
  for (let node = anchor.parentElement; node && node !== document.body; node = node.parentElement) {
    if (/auto|scroll|overlay/.test(getComputedStyle(node).overflowY)) return node;
  }
  return document.scrollingElement as HTMLElement;
}

export function SearchableSelect({
  label,
  children,
  value,
  defaultValue,
  onValueChange,
  name,
  required,
  disabled,
  id,
}: SearchableSelectProps) {
  const options = Children.toArray(children)
    .filter(
      (child): child is ReactElement<OptionProps> =>
        isValidElement(child) && child.type === 'option',
    )
    .map(({ props }, index) => {
      const text = optionText(props.children);
      const keywords = props['data-search'] ?? '';
      return {
        value: String(props.value ?? text),
        text,
        disabled: !!props.disabled,
        index,
        search: text + ' ' + keywords,
        detail: keywords && !text.includes(keywords) ? keywords : '',
      };
    });
  const [localValue, setLocalValue] = useState(String(defaultValue ?? options[0]?.value ?? ''));
  const selected = options.find((option) => option.value === String(value ?? localValue));
  const hasSelection = !!selected?.value && !selected.disabled;
  const placeholder =
    options.find((option) => !option.value || option.disabled)?.text ?? 'בחירה מהרשימה';
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState<number>();
  const root = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const parts = searchTerms(query);
  const filtered = options.filter(
    (option) =>
      (!parts.length ||
        (option.value && !option.disabled && matchesSearchText(option.search, parts))) &&
      !(option.disabled && option.value === '__choose'),
  );
  const selectable = filtered.filter((option) => !option.disabled);
  const active = selectable.find((option) => option.index === activeIndex);

  useEffect(() => {
    input.current?.setCustomValidity(required && !hasSelection ? 'יש לבחור אפשרות מהרשימה' : '');
  }, [required, hasSelection]);

  useLayoutEffect(() => {
    if (!open || disabled || !list.current || !root.current) return;
    const panel = list.current;
    const anchor = root.current;
    const scroller = scrollingParent(anchor);
    const documentScroll = scroller === document.scrollingElement;
    const paddingTarget = documentScroll ? document.body : scroller;
    const previousPadding = paddingTarget.style.paddingBottom;
    const basePadding = parseFloat(getComputedStyle(paddingTarget).paddingBottom) || 0;
    let addedPadding = 0;

    function visibleArea() {
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const bounds = scroller.getBoundingClientRect();
      return {
        top: documentScroll ? top : Math.max(top, bounds.top),
        bottom: documentScroll ? bottom : Math.min(bottom, bounds.bottom),
      };
    }

    function place() {
      const bounds = anchor.getBoundingClientRect();
      const { top, bottom } = visibleArea();
      const below = bottom - bounds.bottom - 9;
      panel.style.visibility = bounds.top >= top - 1 && below > 24 ? 'visible' : 'hidden';
      panel.style.width = bounds.width + 'px';
      panel.style.left = bounds.left + 'px';
      panel.style.top = bounds.bottom + 4 + 'px';
      panel.style.maxHeight = Math.min(280, Math.max(0, below)) + 'px';
    }

    function makeRoom() {
      const { top, bottom } = visibleArea();
      const bounds = anchor.getBoundingClientRect();
      const usableHeight = Math.max(0, bottom - top - bounds.height - 20);
      const desired = Math.min(180, panel.scrollHeight + 2, usableHeight);
      const needed = Math.ceil(desired - (bottom - bounds.bottom - 9));
      if (needed > 0) {
        const remaining = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
        if (remaining < needed) {
          addedPadding += Math.ceil(needed - Math.max(0, remaining));
          paddingTarget.style.paddingBottom = basePadding + addedPadding + 'px';
        }
        scroller.scrollTop += needed;
      }
      place();
    }
    function outside(event: PointerEvent) {
      if (!anchor.contains(event.target as Node)) setOpen(false);
    }
    panel.style.width = anchor.getBoundingClientRect().width + 'px';
    panel.showPopover?.();
    makeRoom();
    window.addEventListener('resize', makeRoom);
    window.addEventListener('scroll', place, true);
    window.visualViewport?.addEventListener('resize', makeRoom);
    window.visualViewport?.addEventListener('scroll', place);
    document.addEventListener('pointerdown', outside);
    return () => {
      panel.hidePopover?.();
      if (addedPadding) paddingTarget.style.paddingBottom = previousPadding;
      window.removeEventListener('resize', makeRoom);
      window.removeEventListener('scroll', place, true);
      window.visualViewport?.removeEventListener('resize', makeRoom);
      window.visualViewport?.removeEventListener('scroll', place);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open, disabled]);

  useLayoutEffect(() => {
    if (!open || !active || !list.current) return;
    const item = document.getElementById(listId + '-' + active.index);
    if (!item) return;
    const panel = list.current;
    const bounds = panel.getBoundingClientRect();
    const row = item.getBoundingClientRect();
    if (row.bottom > bounds.bottom) panel.scrollTop += row.bottom - bounds.bottom + 4;
    if (row.top < bounds.top) panel.scrollTop -= bounds.top - row.top + 4;
  }, [open, active?.index, listId]);

  function show(index?: number) {
    setQuery('');
    setActiveIndex(index ?? selected?.index);
    setOpen(true);
  }
  function choose(option: (typeof options)[number]) {
    setLocalValue(option.value);
    onValueChange?.(option.value);
    setOpen(false);
  }
  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!open) show();
      else if (active ?? selectable[0]) choose(active ?? selectable[0]);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const forward = event.key === 'ArrowDown';
    if (!open) {
      const available = options.filter((option) => !option.disabled);
      show(
        (forward ? (available.find((option) => option.value) ?? available[0]) : available.at(-1))
          ?.index,
      );
      return;
    }
    const current = active ? selectable.indexOf(active) : forward ? -1 : selectable.length;
    setActiveIndex(
      selectable[Math.max(0, Math.min(selectable.length - 1, current + (forward ? 1 : -1)))]?.index,
    );
  }

  return (
    <span className="searchable-select" ref={root} data-open={open || undefined}>
      <input
        ref={input}
        id={id}
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={open && !disabled}
        aria-controls={open && !disabled ? listId : undefined}
        aria-activedescendant={
          open && !disabled && active ? listId + '-' + active.index : undefined
        }
        aria-required={required}
        data-value={hasSelection ? selected.value : ''}
        disabled={disabled}
        type="text"
        autoComplete="off"
        placeholder={open ? 'הקלידו לחיפוש…' : placeholder}
        value={open && !disabled ? query : hasSelection ? selected.text : ''}
        onFocus={(event) => {
          if (!open) event.currentTarget.select();
        }}
        onClick={() => {
          if (!open) show();
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(undefined);
          setOpen(true);
        }}
        onKeyDown={handleKey}
      />
      {name && (
        <input
          type="hidden"
          name={name}
          value={hasSelection ? selected.value : ''}
          disabled={disabled}
        />
      )}
      {open ? (
        <Search className="searchable-select-icon" size={16} aria-hidden="true" />
      ) : (
        <ChevronDown className="searchable-select-icon" size={17} aria-hidden="true" />
      )}
      {open && !disabled && (
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label={label}
          popover="manual"
          className="searchable-select-list"
          dir="rtl"
        >
          {filtered.map((option) => (
            <div
              key={option.index}
              id={listId + '-' + option.index}
              role="option"
              data-option-value={option.value}
              aria-selected={selected?.index === option.index}
              aria-disabled={option.disabled || undefined}
              data-active={active?.index === option.index || undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.preventDefault();
                if (!option.disabled) choose(option);
              }}
            >
              <span className="searchable-option-label">
                <span>{option.text}</span>
                {option.detail && (
                  <small>
                    <bdi>{option.detail}</bdi>
                  </small>
                )}
              </span>
              {hasSelection && selected.index === option.index && (
                <Check size={14} aria-hidden="true" />
              )}
            </div>
          ))}
          {!filtered.length && (
            <div className="searchable-select-empty" role="status">
              לא נמצאו תוצאות
            </div>
          )}
        </div>
      )}
    </span>
  );
}
