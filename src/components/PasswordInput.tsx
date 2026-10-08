import { useId, useState, type ComponentProps } from 'react';
import { Eye, EyeOff } from 'lucide-react';

/** Password visibility is local to this field and hidden whenever it is mounted. */
export function PasswordInput({ id, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);
  const toggleLabel = visible ? 'הסתרת סיסמה' : 'הצגת סיסמה';
  return (
    <span className="password-input">
      <input {...props} id={inputId} type={visible ? 'text' : 'password'} />
      <button
        type="button"
        className="password-visibility"
        aria-label={toggleLabel}
        aria-controls={inputId}
        aria-pressed={visible}
        title={toggleLabel}
        disabled={props.disabled}
        onClick={() => setVisible((value) => !value)}
      >
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </span>
  );
}
