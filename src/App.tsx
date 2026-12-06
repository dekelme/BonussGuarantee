import { Reviews } from './pages/Reviews';
import { useState } from 'react';
import { useQueryState, updateView } from './lib/query-state';
import {
  LayoutDashboard,
  ShieldCheck,
  Layers3,
  Building2,
  Landmark,
  ClipboardCheck,
  HandCoins,
  FileChartColumn,
  TrendingUp,
  Bell,
  History,
  Settings2,
  LogOut,
  Menu,
  ChevronDown,
  X,
  UsersRound,
} from 'lucide-react';
import { can, statuses, type Bootstrap, type Guarantee, type Portfolio } from '../shared/domain';
import { api, useApi } from './lib/api';
import { Loading, ErrorBox } from './components/ui';
import { Dashboard } from './pages/Dashboard';
import { Guarantees } from './pages/Guarantees';
import { FrontersPage } from './pages/Fronters';
import { Facilities } from './pages/Facilities';
import { Directories } from './pages/Directories';
import { Audit, Reports } from './pages/Operations';
import { Alerts } from './pages/Alerts';
import { Administration } from './pages/Administration';
import { Indices } from './features/Indexation';
import { Agents } from './pages/Agents';
import { FacilityDetail } from './features/FacilityDetail';
import { NewGuarantee } from './features/NewGuarantee';
import { GuaranteeDetail } from './features/GuaranteeDetail';
import { EntityForm, type EntityKind } from './features/EntityForm';
const navigation = [
  { id: 'dashboard', label: 'סקירת תיק', icon: LayoutDashboard },
  { id: 'guarantees', label: 'ערבויות', icon: ShieldCheck },
  { id: 'reviews', label: 'תור אישורים', icon: ClipboardCheck },
  { id: 'facilities', label: 'מסגרות', icon: Layers3 },
  { id: 'companies', label: 'חברות וקבוצות', icon: Building2 },
  { id: 'beneficiaries', label: 'מוטבים', icon: HandCoins },
  { id: 'fronters', label: 'פרונטרים', icon: Landmark },
  { id: 'agents', label: 'סוכנים ועמלות', icon: UsersRound },
  { id: 'reports', label: 'דוחות', icon: FileChartColumn },
  { id: 'indices', label: 'מדדי מחירים', icon: TrendingUp },
  { id: 'alerts', label: 'התראות', icon: Bell },
  { id: 'audit', label: 'יומן ביקורת', icon: History },
  { id: 'settings', label: 'הגדרות', icon: Settings2 },
];
export default function App() {
  const [revision, setRevision] = useState(0),
    [page] = useQueryState(
      'page',
      'reviews',
      navigation.map((n) => n.id),
    ),
    [status] = useQueryState('g.status', 'active', ['', 'pipeline', ...Object.keys(statuses)]);
  const [selected, setSelected] = useQueryState<string | undefined>(
      'guarantee',
      undefined,
      undefined,
      'push',
    ),
    [newRequest, setNewRequest] = useState<boolean | Guarantee>(false),
    [entity, setEntity] = useState<EntityKind>();
  const [selectedFacility, setSelectedFacility] = useQueryState<string | undefined>(
    'facility',
    undefined,
    undefined,
    'push',
  );
  const [mobile, setMobile] = useState(false),
    [showStages, setShowStages] = useState(false),
    [toast, setToast] = useState('');
  const bootstrap = useApi<Bootstrap>('/bootstrap', revision),
    portfolio = useApi<Portfolio>('/portfolio', revision);
  const counts = useApi<Record<string, number>>('/guarantees/counts', revision);
  const reviewCounts = useApi<{ total: number }>('/reviews/counts', revision);
  const [draftRevision, setDraftRevision] = useState(0);
  const formDraft = useApi<{ draft: { id: string } | null }>(
    page === 'guarantees' &&
      status === 'draft' &&
      bootstrap.data &&
      can(bootstrap.data.user.role, 'write')
      ? '/request-form-draft'
      : null,
    revision + draftRevision,
  );
  const b = bootstrap.data,
    p = portfolio.data;
  function navigate(id: string, filter = '') {
    updateView(
      {
        page: id,
        ...(id === 'guarantees' ? { 'g.status': filter, 'g.facility': '', 'g.page': 1 } : {}),
        guarantee: undefined,
        facility: undefined,
      },
      'push',
    );
    setMobile(false);
    setShowStages(false);
  }
  function refresh() {
    setRevision((x) => x + 1);
    setToast('הנתונים נשמרו');
    window.setTimeout(() => setToast(''), 3500);
  }
  async function logout() {
    try {
      await api('/auth/logout', {});
      window.dispatchEvent(new Event('session-expired'));
    } catch (error) {
      setToast((error as Error).message);
    }
  }
  const groups = [
    {
      title: 'תיק הערבויות',
      items: [
        ['', 'כל הערבויות'],
        ['active', 'ערבויות פעילות'],
        ['expired', 'ערבויות שפקעו'],
      ],
    },
    {
      title: 'הנפקת ערבות',
      items: [
        ['draft', 'טיוטות'],
        ['approval', 'באישור'],
        ['payment', 'ממתינות לתשלום'],
        ['ready', 'מוכנות להנפקה'],
      ],
    },
    {
      title: 'סיום וטיפול',
      items: [
        ['returned', 'הוחזרו ושוחררו'],
        ['claimed', 'חילוט'],
        ['cancelled', 'בקשות שבוטלו'],
      ],
    },
  ];
  const selectedStage = groups
    .flatMap((group) => group.items)
    .find(([value]) => value === status)?.[1];
  return (
    <div className="workbench">
      <aside className={`work-rail ${mobile ? 'is-open' : ''}`}>
        <button
          className="rail-brand"
          aria-label="לערבויות הפעילות"
          onClick={() => navigate('guarantees', 'active')}
        >
          <img className="bonuss-logo" src="/bonuss-logo.png" alt="" />
        </button>
        <button
          className="rail-close icon-button"
          aria-label="סגירת תפריט"
          onClick={() => setMobile(false)}
        >
          <X />
        </button>
        <nav aria-label="ניווט ראשי">
          {navigation
            .filter((n) => n.id !== 'audit' || ['admin', 'manager'].includes(b?.user.role ?? ''))
            .map((n) => (
              <button
                key={n.id}
                className={page === n.id ? 'selected' : ''}
                onClick={() => navigate(n.id)}
              >
                <n.icon size={18} />
                <span>{n.label}</span>
                {n.id === 'alerts' && !!p?.alerts.length && <i>{p.alerts.length}</i>}
                {n.id === 'reviews' && !!reviewCounts.data?.total && (
                  <i>{reviewCounts.data.total}</i>
                )}
              </button>
            ))}
        </nav>
        <div className="rail-footer">
          <button onClick={() => navigate('settings')}>
            {b?.user.name ?? 'משתמש'}
            <small>{b?.user.email}</small>
          </button>
          <button onClick={logout}>
            <LogOut size={14} />
            יציאה
          </button>
        </div>
      </aside>
      {mobile && <div className="rail-scrim" onClick={() => setMobile(false)} />}
      <div className="work-paper">
        <header className="work-title">
          <button
            className="rail-toggle icon-button"
            aria-label="פתיחת תפריט"
            onClick={() => setMobile(true)}
          >
            <Menu />
          </button>
          <h1>
            {page === 'guarantees' ? 'ניהול ערבויות' : navigation.find((n) => n.id === page)?.label}
          </h1>
        </header>
        <div className={`work-columns ${page === 'guarantees' ? 'has-process' : 'single-column'}`}>
          {page === 'guarantees' && (
            <aside className="process-nav" aria-label="שלבי טיפול בערבות">
              <div className="process-caption">ניהול תיק הערבויות</div>
              <button
                type="button"
                className="process-toggle"
                aria-expanded={showStages}
                aria-controls="guarantee-stages"
                onClick={() => setShowStages(!showStages)}
              >
                <span>שלבי טיפול{selectedStage ? ` · ${selectedStage}` : ''}</span>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
              <div className="process-groups" id="guarantee-stages" data-expanded={showStages}>
                {groups.map((group) => (
                  <section key={group.title}>
                    <h2>{group.title}</h2>
                    {group.items.map(([value, label]) => (
                      <button
                        key={value}
                        className={status === value ? 'selected' : ''}
                        aria-pressed={status === value}
                        onClick={() => navigate('guarantees', value)}
                      >
                        <span>{label}</span>
                        <b
                          className={
                            ['approval', 'payment', 'claimed'].includes(value) ? 'rose' : ''
                          }
                        >
                          {value
                            ? (counts.data?.[value] ?? 0)
                            : Object.values(counts.data ?? {}).reduce((a, b) => a + b, 0)}
                        </b>
                      </button>
                    ))}
                  </section>
                ))}
              </div>
              <div className="process-note">
                <span className="status-dot" />
                נתוני {b?.demo ? 'סביבת פיתוח' : 'המערכת'}
                <small>{p ? new Date(p.asOf).toLocaleDateString('he-IL') : ''}</small>
              </div>
            </aside>
          )}
          <main className="work-content">
            <div className="work-breadcrumb">
              ניהול ערבויות <span>/</span> {navigation.find((n) => n.id === page)?.label}
              {page === 'guarantees' && status && (
                <> / {statuses[status as keyof typeof statuses]}</>
              )}
            </div>
            <ErrorBox message={bootstrap.error || portfolio.error} />
            {!b || !p ? (
              <Loading />
            ) : (
              <>
                {page === 'reviews' && (
                  <Reviews revision={revision} user={b.user} onNew={() => setNewRequest(true)} />
                )}
                {page === 'dashboard' && (
                  <Dashboard data={p} onSelect={setSelected} onNavigate={navigate} />
                )}
                {(page === 'guarantees' || page === 'pipeline') && (
                  <>
                    {page === 'guarantees' && status === 'draft' && formDraft.data?.draft && (
                      <div className="info-box inline-actions">
                        <span>יש לך טיוטת בקשת ערבות שטרם הוגשה.</span>
                        <button
                          type="button"
                          className="button secondary"
                          onClick={() => setNewRequest(true)}
                        >
                          המשך עריכת הטיוטה
                        </button>
                      </div>
                    )}
                    <Guarantees
                      bootstrap={b}
                      revision={revision}
                      onSelect={setSelected}
                      onNew={() => setNewRequest(true)}
                      pipeline={page === 'pipeline'}
                    />
                  </>
                )}
                {page === 'facilities' && (
                  <Facilities
                    bootstrap={b}
                    revision={revision}
                    onNew={() => setEntity('facilities')}
                    onOpen={setSelectedFacility}
                  />
                )}
                {(page === 'companies' || page === 'beneficiaries') && (
                  <Directories
                    key={page}
                    revision={revision}
                    kind={page}
                    bootstrap={b}
                    onNew={() => setEntity(page)}
                    onChanged={refresh}
                  />
                )}
                {page === 'alerts' && (
                  <Alerts
                    data={p}
                    bootstrap={b}
                    onSelect={(id) =>
                      id === 'indices'
                        ? navigate('indices')
                        : b.facilities.some((f) => f.id === id)
                          ? setSelectedFacility(id)
                          : setSelected(id)
                    }
                    onChanged={refresh}
                  />
                )}
                {page === 'fronters' && (
                  <FrontersPage
                    bootstrap={b}
                    revision={revision}
                    onChanged={refresh}
                    onSelect={setSelected}
                  />
                )}
                {page === 'reports' && <Reports data={p} bootstrap={b} revision={revision} />}
                {page === 'audit' && <Audit revision={revision} />}
                {page === 'settings' && <Administration bootstrap={b} onChanged={refresh} />}
                {page === 'indices' && <Indices user={b.user} />}
                {page === 'agents' && (
                  <Agents user={b.user} onSelect={setSelected} revision={revision} />
                )}
              </>
            )}
          </main>
        </div>
      </div>
      {b && newRequest && (
        <NewGuarantee
          bootstrap={b}
          template={typeof newRequest === 'object' ? newRequest : undefined}
          onClose={() => {
            setNewRequest(false);
            setDraftRevision((r) => r + 1);
          }}
          onSaved={(id) => {
            setNewRequest(false);
            updateView({ guarantee: id, 'guarantee.tab': 'workflow' }, 'push');
            refresh();
          }}
        />
      )}
      {b && selected && !newRequest && (
        <GuaranteeDetail
          key={selected}
          id={selected}
          bootstrap={b}
          revision={revision}
          onClose={() => setSelected(undefined)}
          onChanged={refresh}
          onReuse={setNewRequest}
        />
      )}
      {b && selectedFacility && !selected && (
        <FacilityDetail
          key={selectedFacility}
          id={selectedFacility}
          bootstrap={b}
          onClose={() => setSelectedFacility(undefined)}
          onChanged={refresh}
          onSelect={(id) => {
            updateView({ facility: undefined, guarantee: id }, 'push');
          }}
          onGuarantees={(id, status) => {
            updateView(
              {
                facility: undefined,
                page: 'guarantees',
                'g.facility': id,
                'g.status': status ?? '',
                'g.search': '',
                'g.filters': {},
                'g.type': '',
                'g.page': 1,
              },
              'push',
            );
          }}
        />
      )}
      {b && entity && (
        <EntityForm
          kind={entity}
          bootstrap={b}
          onDirectoryChanged={refresh}
          onClose={() => setEntity(undefined)}
          onSaved={() => {
            setEntity(undefined);
            refresh();
          }}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
