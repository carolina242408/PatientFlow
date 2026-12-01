import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { Button } from '@/components/Button'
import { LastUpdatedCard } from '@/components/LastUpdatedCard'
import { useOutletContext } from 'react-router'
import type { AppOutletContext } from '@/layout/ManagerScopeContext'
import ManagerScopeSelector from '@/layout/ManagerScopeSelector'
import { useKeycloak, type AccessScopeType } from '../auth/context'
import type { UpcomingDischarge } from '@/components/dashboard_components/UpcomingDischargesTable'
import type { ForecastCardData } from '@/components/dashboard_components/ForecastCard'
import DischargeForecastBarChart from '@/components/dashboard_components/DischargeForecastBarChart'
import HospitalStayByConditionTable, { type HospitalStayForecast } from '@/components/dashboard_components/HospitalStayByConditionTable'
import OccupancyBarChart from '@/components/dashboard_components/OccupancyBarChart'
import UpcomingDischargesTable from '@/components/dashboard_components/UpcomingDischargesTable'
import DischargeForecastWidget from '../dashboard_widgets/DischargeForecastWidget'
import ForecastWidget from '../dashboard_widgets/ForecastWidget'
import HospitalStayByConditionWidget from '../dashboard_widgets/HospitalStayByConditionWidget'
import OccupancyWidget from '../dashboard_widgets/OccupancyWidget'
import OccupancyRateWidget from '../dashboard_widgets/OccupancyRateWidget'
import UpcomingDischargesWidget from '../dashboard_widgets/UpcomingDischargesWidget'
import {
  getDashboardWidgets,
  type DashboardWidgetId,
} from '../dashboard_widgets/widgetConfig'
import {
  fetchBeds,
  fetchDischargeForecast,
  fetchIndicators,
  fetchOccupancy,
  fetchPatientsExceededStay,
  fetchStayByCondition,
  type BedView,
} from '../api/operational'
import PatientsExceededStayWidget from '@/dashboard_widgets/PatientsExceededStayWidget'
import ManualAdmissionWidget from '@/dashboard_widgets/ManualAdmissionWidget'

type Scope = 'LHU' | 'Unit' | 'Service'

const CRITICAL_THRESHOLD = 80

const UPCOMING_WINDOW_MS = 72 * 60 * 60 * 1000 // 72h
const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

// Altas previstas (modelo ou plano manual) entre agora e as próximas 72h.
const toUpcomingDischarges = (beds: BedView[], language?: string): UpcomingDischarge[] => {
  const startOfToday = new Date().setHours(0, 0, 0, 0)
  const now = Date.now()

  return beds
    .filter((bed) => {
      if (!bed.expectedDischargeAt) return false
      const expectedAt = Date.parse(bed.expectedDischargeAt)
      return expectedAt >= now && expectedAt <= now + UPCOMING_WINDOW_MS
    })
    .sort((a, b) => Date.parse(a.expectedDischargeAt!) - Date.parse(b.expectedDischargeAt!))
    .map((bed) => {
      const at = new Date(bed.expectedDischargeAt!)

      const DAY_MS = 86_400_000 // 24h in ms
      const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - startOfToday) / DAY_MS)

      return {
        patient: bed.patientName ?? '—',
        room: bed.roomCode,
        bed: bed.code,
        service: bed.serviceName,
        day:
          // TODO: utilizar dayjs ou date-fns para internacionalização de datas, em vez de Intl.DateTimeFormat.
          days === 0 ? 'today'
          : days === 1 ? 'tomorrow'
          : new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short' }).format(at),
        time: new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(at),
      }
    })
}

type DashboardItem =
  | 'service'
  | 'unit'
  | 'discharges'
  | 'lengthOfStay'
  | 'upcomingDischarges'
  | 'exceededStay'

const getProfileScope = (scopeType: AccessScopeType | null): Scope | undefined => {
  switch (scopeType) {
    case 'LHU': return 'LHU'
    case 'UNIT': return 'Unit'
    case 'SERVICE': return 'Service'
    default: return undefined
  }
}

const Dashboard = () => {
  const { t, i18n } = useTranslation()
  const { user } = useKeycloak()
  const [initialTimestamp] = useState(() => new Date())
  const { managerScope } = useOutletContext<AppOutletContext>()
  const [expandedItem, setExpandedItem] = useState<DashboardItem | null>(null)
  const dashboardDialogRef = useRef<HTMLDialogElement>(null)
  const profileScope = getProfileScope(user?.scopeType ?? null)
  const dashboardWidgets: readonly DashboardWidgetId[] = getDashboardWidgets(user?.scopeType)
  const hasConfiguredWidgets = dashboardWidgets.length > 0
  const hasWidget = (widgetId: DashboardWidgetId) => dashboardWidgets.includes(widgetId)
  
  const {
    data: occupancy,
    isPending: occupancyPending,
    isError: occupancyError,
    dataUpdatedAt: occupancyUpdatedAt,
  } = useQuery({
    queryKey: ['dashboard-occupancy', managerScope.root?.id],
    queryFn: () => fetchOccupancy(managerScope.scope),
    enabled:
      hasConfiguredWidgets &&
      user?.roles.includes('MANAGER_ROLE') === true &&
      Boolean(managerScope.root),
    refetchInterval: 30_000,
  })
  
  const { data: indicators, dataUpdatedAt: indicatorsUpdatedAt } = useQuery({
    queryKey: ['dashboard-indicators', managerScope.root?.id],
    queryFn: () => fetchIndicators(managerScope.scope),
    enabled: Boolean(managerScope.root),
    refetchInterval: 30_000,
  })
  
  //const { data: forecast } = useQuery({
  //  queryKey: ['dashboard-forecast', managerScope.root?.id],
  //  queryFn: () => fetchOccupancyForecast(managerScope.scope),
  //  enabled: Boolean(managerScope.root),
  //  refetchInterval: 60_000,
  //})
  
  const { data: dischargeByDay = [], dataUpdatedAt: dischargeUpdatedAt } = useQuery({
    queryKey: ['dashboard-discharge-forecast', managerScope.root?.id],
    queryFn: () => fetchDischargeForecast(managerScope.scope),
    enabled: Boolean(managerScope.root),
    refetchInterval: 60_000,
  })

  const { data: stayByCondition = [], dataUpdatedAt: stayUpdatedAt } = useQuery({
    queryKey: ['dashboard-stay-by-condition', managerScope.root?.id],
    queryFn: () => fetchStayByCondition(managerScope.scope),
    enabled: Boolean(managerScope.root),
    refetchInterval: 60_000,
  })
  
  const { data: upcomingDischarges = [], dataUpdatedAt: upcomingDischargesUpdatedAt } = useQuery({
    queryKey: ['beds', 'upcoming-discharges', managerScope.root?.id, i18n.resolvedLanguage],
    // O backend limita size a 100: só as primeiras 100 camas ocupadas do âmbito entram na tabela.
    queryFn: () => fetchBeds(managerScope.scope, 'OCCUPIED', 0, 100),
    enabled: Boolean(managerScope.root),
    select: (page) => toUpcomingDischarges(page.content, i18n.resolvedLanguage),
    // Sem cliente WebSocket no frontend: polling para a previsão aparecer sem refresh.
    refetchInterval: 10_000, // 10s
  })

  const { data: exceededStayPatients = [], dataUpdatedAt: exceededStayUpdatedAt } = useQuery({
    queryKey: ['dashboard-patients-exceeded-stay', managerScope.root?.id],
    queryFn: () => fetchPatientsExceededStay(managerScope.scope),
    enabled: Boolean(managerScope.root),
    refetchInterval: 60_000,
  })

  const latestUpdateTimestamp = Math.max(
    occupancyUpdatedAt,
    indicatorsUpdatedAt,
    dischargeUpdatedAt,
    stayUpdatedAt,
    upcomingDischargesUpdatedAt,
    exceededStayUpdatedAt,
  )

  const lastUpdatedAt = useMemo(
    () => (latestUpdateTimestamp > 0 ? new Date(latestUpdateTimestamp) : initialTimestamp),
    [latestUpdateTimestamp, initialTimestamp],
  )

  useEffect(() => {
    const dialog = dashboardDialogRef.current
    if (expandedItem && dialog && !dialog.open) dialog.showModal()
  }, [expandedItem])

  const today = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date())

  const dischargeForecast = dischargeByDay.map((item) => ({
    day: WEEKDAY_KEYS[item.dayOfWeek - 1] ?? 'mon',
    count: item.expectedDischarges,
  }))
  const serviceOccupancy = occupancy?.services.length
    ? occupancy.services
    : indicators
      ? [{
          id: managerScope.root?.id ?? 'scope',
          name: managerScope.root?.name ?? '—',
          occupied: indicators.beds.occupied,
          capacity: indicators.beds.capacity,
          occupancyPercent: indicators.beds.occupancyPercent,
        }]
      : []
  const wingOccupancy = occupancy?.wings ?? []
  const unitOccupancy = occupancy?.units ?? []
  const occupancyChartRows = profileScope === 'Service' ? wingOccupancy : serviceOccupancy
  const occupancyChartTranslation = profileScope === 'Service' ? 'dashboard.perWing' : 'dashboard.perService'
  const occupancyRate = serviceOccupancy.reduce(
    (summary, item) => ({
      occupiedBeds: summary.occupiedBeds + item.occupied,
      totalBeds: summary.totalBeds + item.capacity,
    }),
    { occupiedBeds: 0, totalBeds: 0 },
  )

  const savedThreshold = (() => {
    const raw = localStorage.getItem('patientflow.criticalThreshold')
    if (raw === null) return null
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed >= 1 && parsed <= 100 ? parsed : null
  })()

  const criticalThreshold =
    savedThreshold ??
    indicators?.thresholds.occupancyCriticalPercent ??
    occupancy?.criticalOccupancyPercent ??
    CRITICAL_THRESHOLD

  if (managerScope.isPending) {
    return <div className="p-6">{t('managerHierarchy.loading')}</div>
  }
  if (managerScope.isError) {
    return <div className="p-6 text-red-600">{t('lhuHierarchy.error')}</div>
  }
  if (!managerScope.root) {
    return <div className="p-6">{t('lhuHierarchy.noData')}</div>
  }
  if (!profileScope) return null

  // const metrics = SCOPE_METRICS[profileScope]

  const forecasts: ForecastCardData[] = [
    {
      id: 'today',
      label: t('dashboard.forecast.todayLabel'),
      value: indicators?.stays.expectedDischarges24h ?? null,
      tone: 'bg-amber-100/80 text-amber-800',
    },
    {
      id: 'next48Hours',
      label: t('dashboard.forecast.next48Label'),
      value: indicators?.stays.expectedDischarges48h ?? null,
      tone: 'bg-amber-100/80 text-amber-800',
    },
  ]
  const lengthOfStayForecast: HospitalStayForecast[] = stayByCondition.map((item) => ({
        code: item.code,
        name: item.name,
        minimumDays: Math.round(item.meanDays),
        maximumDays: Math.round(item.meanDays),
      }))

  const serviceName = managerScope.root?.name ?? '—'

  const widgets: Record<DashboardWidgetId, ReactNode> = {
    occupancy: (
      <OccupancyWidget
        translationKey={profileScope === 'Service' ? 'dashboard.perWing' : 'dashboard.perService'}
        rows={occupancyChartRows}
        criticalThreshold={criticalThreshold}
        isPending={occupancyPending}
        isError={occupancyError}
        onExpand={() => setExpandedItem('service')}
      />
    ),
    occupancyByUnit: (
      <OccupancyWidget
        translationKey="dashboard.perUnit"
        rows={unitOccupancy}
        criticalThreshold={criticalThreshold}
        isPending={occupancyPending}
        isError={occupancyError}
        onExpand={() => setExpandedItem('unit')}
      />
    ),
    occupancyRate: (
      <OccupancyRateWidget
        scope={profileScope}
        occupiedBeds={occupancyRate.occupiedBeds}
        totalBeds={occupancyRate.totalBeds}
        criticalThreshold={criticalThreshold}
      />
    ),
    forecast: <ForecastWidget forecasts={forecasts} />,
    dischargeForecast: (
      <DischargeForecastWidget
        forecast={dischargeForecast}
        onExpand={() => setExpandedItem('discharges')}
      />
    ),
    hospitalStayByCondition: (
      <HospitalStayByConditionWidget
        forecasts={lengthOfStayForecast}
        onExpand={() => setExpandedItem('lengthOfStay')}
      />
    ),
    upcomingDischarges: (
      <UpcomingDischargesWidget
        discharges={upcomingDischarges}
        onExpand={() => setExpandedItem('upcomingDischarges')}
      />
    ),
    exceededStay: (
      <PatientsExceededStayWidget
        patients={exceededStayPatients}
        onExpand={() => setExpandedItem('exceededStay')}
      />
    ),
    manualAdmission: <ManualAdmissionWidget />,
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-6">
      {managerScope.hasMultipleScopes && managerScope.root && (
        <ManagerScopeSelector
          scopes={managerScope.scopes}
          selectedScope={managerScope.root}
          onSelect={managerScope.selectScope}
        />
      )}
      {/* Header */}
      <section className="flex flex-col items-start justify-between gap-4 xl:flex-row xl:items-end">
        <div>
          <p className="text-sm font-medium capitalize text-blue-600">{today}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            {t(`dashboard.scopes.${profileScope}.title`)}
          </h1>
          <p className="mt-1.5 text-sm text-gray-500">
            {t(`dashboard.scopes.${profileScope}.description`, { service: serviceName })}
          </p>
        </div>
        <LastUpdatedCard timestamp={lastUpdatedAt} />
      </section>

      {(hasWidget('occupancyRate') || hasWidget('forecast')) && (
        <section className="grid min-w-0 grid-cols-1 gap-4 2xl:grid-cols-4">
          {hasWidget('occupancyRate') && (
            <div className="2xl:col-span-2">{widgets.occupancyRate}</div>
          )}
          {hasWidget('forecast') && (
            <div className="2xl:col-span-2">{widgets.forecast}</div>
          )}
        </section>
      )}

      {(hasWidget('occupancy') || hasWidget('occupancyByUnit')) && (
        <section className="grid min-w-0 grid-cols-1 gap-4 2xl:grid-cols-2">
          {hasWidget('occupancy') && <div>{widgets.occupancy}</div>}
          {hasWidget('occupancyByUnit') && <div>{widgets.occupancyByUnit}</div>}
        </section>
      )}

      {(hasWidget('dischargeForecast') || hasWidget('hospitalStayByCondition')) && (
        <section className="grid min-w-0 grid-cols-1 gap-4 2xl:grid-cols-2">
          {hasWidget('dischargeForecast') && <div>{widgets.dischargeForecast}</div>}
          {hasWidget('hospitalStayByCondition') && (
            <div>{widgets.hospitalStayByCondition}</div>
          )}
        </section>
      )}

      <dialog
        ref={dashboardDialogRef}
        aria-labelledby="dashboard-item-dialog-title"
        onClose={() => setExpandedItem(null)}
        className="dashboard-chart-dialog w-[calc(100%-2rem)] max-w-6xl overflow-y-auto rounded-2xl border border-gray-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-black/40"
      >
        {expandedItem && (
          <div className="p-6 sm:p-8">
            <header className="mb-6 flex items-start justify-between gap-4 border-b border-gray-200 pb-5">
              <div>
                <h2 id="dashboard-item-dialog-title" className="text-xl font-semibold text-slate-900">
                  {t(
                    expandedItem === 'service'
                      ? `${occupancyChartTranslation}.title`
                      : expandedItem === 'unit'
                        ? 'dashboard.perUnit.title'
                        : expandedItem === 'discharges'
                          ? 'dashboard.forecastChart.title'
                          : expandedItem === 'lengthOfStay'
                            ? 'dashboard.lengthOfStay.title'
                            : 'dashboard.discharges.title',
                  )}
                </h2>
                <p className="mt-1 text-sm text-gray-500">
                  {t(
                    expandedItem === 'service'
                      ? `${occupancyChartTranslation}.body`
                      : expandedItem === 'unit'
                        ? 'dashboard.perUnit.body'
                        : expandedItem === 'discharges'
                          ? 'dashboard.forecastChart.body'
                          : expandedItem === 'lengthOfStay'
                            ? 'dashboard.lengthOfStay.body'
                            : 'dashboard.discharges.body',
                  )}
                </p>
              </div>
              <Button
                type="button"
                autoFocus
                variant="ghost"
                onClick={() => dashboardDialogRef.current?.close()}
                aria-label={t('dashboard.closeExpandedItem')}
                className="rounded-lg p-2 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <X aria-hidden="true" className="h-5 w-5" />
              </Button>
            </header>

            {hasWidget('occupancy') && expandedItem === 'service' && (
              <OccupancyBarChart
                rows={occupancyChartRows}
                criticalThreshold={criticalThreshold}
                expanded
              />
            )}

            {hasWidget('occupancyByUnit') && expandedItem === 'unit' && (
              <OccupancyBarChart
                rows={unitOccupancy}
                criticalThreshold={criticalThreshold}
                expanded
              />
            )}

            {hasWidget('dischargeForecast') && expandedItem === 'discharges' && (
              <DischargeForecastBarChart forecast={dischargeForecast} expanded />
            )}

            {hasWidget('hospitalStayByCondition') && expandedItem === 'lengthOfStay' && (
              <div>
                <HospitalStayByConditionTable
                  forecasts={lengthOfStayForecast}
                  expanded
                />
              </div>
            )}

            {hasWidget('upcomingDischarges') && expandedItem === 'upcomingDischarges' && (
              <div className="overflow-x-auto">
                <UpcomingDischargesTable
                  discharges={upcomingDischarges}
                  expanded
                />
              </div>
            )}
          </div>
        )}
      </dialog>

      {hasWidget('upcomingDischarges') && widgets.upcomingDischarges}
      {hasWidget('exceededStay') && widgets.exceededStay}
      {hasWidget('manualAdmission') && widgets.manualAdmission}
    </div>
  )
}

export default Dashboard