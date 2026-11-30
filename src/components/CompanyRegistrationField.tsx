import { useState } from 'react';
import { Field } from './ui';
import { api } from '../lib/api';

export function CompanyRegistrationField({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState('');
  async function lookup() {
    setChecking(true);
    setResult('');
    try {
      const data = await api<{ status: string; name?: string; companyStatus?: string }>(
        '/companies/registry-lookup?' + new URLSearchParams({ registration: value }),
      );
      setResult(
        data.status === 'found'
          ? `נמצא ברשם החברות: ${data.name}${data.companyStatus ? ' · ' + data.companyStatus : ''}`
          : data.status === 'notFound'
            ? 'מספר החברה לא נמצא במאגר הפומבי של רשם החברות.'
            : 'לא התקבלה תשובה מרשם החברות. אפשר לבדוק שוב בהמשך.',
      );
    } catch (e) {
      setResult((e as Error).message);
    } finally {
      setChecking(false);
    }
  }
  return (
    <div>
      <Field label="ח.פ. *">
        <input
          name="registration"
          value={value}
          onChange={(e) => {
            setValue(e.target.value.replace(/\D/g, '').slice(0, 9));
            setResult('');
          }}
          readOnly={checking}
          inputMode="numeric"
          pattern="[0-9]{9}"
          maxLength={9}
          required
        />
      </Field>
      <button
        type="button"
        className="button secondary"
        disabled={checking || !/^\d{9}$/.test(value)}
        onClick={() => void lookup()}
      >
        {checking ? 'בודק…' : 'בדיקה ברשם החברות'}
      </button>
      {result && <small role="status">{result}</small>}
    </div>
  );
}
