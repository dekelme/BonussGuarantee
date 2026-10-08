import { Plus } from 'lucide-react';
import { type Bootstrap, can } from '../../shared/domain';
import { FacilityRegister } from '../components/FacilityRegister';
export function Facilities({
  bootstrap,
  onNew,
  onOpen,
  revision = 0,
}: {
  bootstrap: Bootstrap;
  onNew: () => void;
  onOpen: (id: string) => void;
  revision?: number;
}) {
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>מסגרות ערבויות</h1>
          <p>תנאים, תמחור, בטוחות ואישורי ועדה</p>
        </div>
        {can(bootstrap.user.role, 'sensitive') && (
          <button className="button primary" onClick={onNew}>
            <Plus size={16} />
            מסגרת חדשה
          </button>
        )}
      </div>
      <FacilityRegister user={bootstrap.user} revision={revision} onOpen={onOpen} />
    </>
  );
}
