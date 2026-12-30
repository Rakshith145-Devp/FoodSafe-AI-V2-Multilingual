import { useState } from 'react';
import {
  Check,
  Edit3,
  HeartPulse,
  Leaf,
  Plus,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  BUILDER_CATEGORIES,
  MAX_CUSTOM_PROFILE_ENTRIES,
  NUTRIENT_META,
  NUTRITION_GOAL_IDS,
  PREDEFINED_ALLERGY_IDS,
  PREDEFINED_DIET_IDS,
  PREDEFINED_HEALTH_IDS,
  deleteCustomProfileEntry,
  getCustomProfileEntries,
  getEffectiveAllergies,
  getEffectiveDiets,
  getEffectiveHealthConditions,
  parseTermListInput,
  toggleExtendedAllergy,
  toggleExtendedDiet,
  toggleExtendedHealthCondition,
  upsertCustomProfileEntry,
} from '@/lib/profileBuilder';
import { Card, SectionTitle } from '@/lib/ui';
import { cn } from '@/lib/uiUtils';
import type {
  AllergenId,
  CustomNutrientRule,
  CustomProfileEntry,
  DietId,
  HealthId,
  NutrientMetricKey,
  Profile,
  ProfileCategory,
} from '@/types';

const CORE_ALLERGY_SET = new Set<string>(PREDEFINED_ALLERGY_IDS);
const CORE_DIET_SET = new Set<string>(PREDEFINED_DIET_IDS);
const CORE_HEALTH_SET = new Set<string>(PREDEFINED_HEALTH_IDS);

function ToggleTile({
  selected,
  label,
  desc,
  onClick,
}: {
  selected: boolean;
  label: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'min-h-[68px] w-full rounded-xl border p-3.5 text-left transition-all duration-150',
        selected
          ? 'border-[#1E4D3B] bg-[#EEF5F0] ring-1 ring-[#1E4D3B]'
          : 'border-[#DCE2DA] bg-white hover:border-[#7CA18C] hover:bg-[#FAF9F6]'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className={cn('text-sm font-semibold', selected ? 'text-[#1E4D3B]' : 'text-[#1B2420]')}>
          {label}
        </span>
        <span
          className={cn(
            'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors',
            selected ? 'border-[#1E4D3B] bg-[#1E4D3B] text-white' : 'border-[#C7D0C9] bg-white'
          )}
        >
          {selected && <Check className="h-3.5 w-3.5" />}
        </span>
      </div>
      <p className={cn('mt-1 text-xs leading-relaxed', selected ? 'text-[#2B5D49]' : 'text-[#526058]')}>
        {desc}
      </p>
    </button>
  );
}

function CustomEntryCard({
  entry,
  onEdit,
  onDelete,
}: {
  entry: CustomProfileEntry;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="rounded-xl border border-[#D4DDD6] bg-[#FAF9F6] p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-[#1B2420]">{entry.name}</span>
            <span className="rounded-md border border-[#D4DDD6] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#3B5E4C]">
              {t('profileBuilder.customBadge')}
            </span>
          </div>
          {entry.ingredientsToAvoid.length > 0 && (
            <p className="mt-1.5 text-xs text-[#526058]">
              <span className="font-semibold text-[#8F201B]">{t('profileBuilder.avoidLabel')}: </span>
              {entry.ingredientsToAvoid.join(', ')}
            </p>
          )}
          {entry.ingredientsPreferred.length > 0 && (
            <p className="mt-1 text-xs text-[#526058]">
              <span className="font-semibold text-[#1E4D3B]">{t('profileBuilder.preferLabel')}: </span>
              {entry.ingredientsPreferred.join(', ')}
            </p>
          )}
          {entry.nutrientsToMonitor.length > 0 && (
            <p className="mt-1 text-xs text-[#526058]">
              <span className="font-semibold text-[#1B2420]">{t('profileBuilder.nutrientsLabel')}: </span>
              {entry.nutrientsToMonitor
                .map((r) => {
                  const nLabel = t(`profileBuilder.nutrients.${r.nutrient}.label`);
                  const op = r.operator === 'max' ? '≤' : '≥';
                  return `${nLabel} ${op} ${r.threshold} ${r.unit}`;
                })
                .join(' · ')}
            </p>
          )}
          {entry.notes && (
            <p className="mt-1.5 text-xs italic text-[#526058]">
              {entry.notes}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onEdit}
            aria-label={t('profileBuilder.editEntry')}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#DCE2DA] bg-white text-[#3B5E4C] transition hover:border-[#1E4D3B] hover:text-[#1E4D3B]"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={t('profileBuilder.deleteEntry')}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5ACA8] bg-white text-[#B91C1C] transition hover:bg-[#FDF3F2]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

interface CustomEntryEditorState {
  id?: string;
  name: string;
  category: ProfileCategory;
  avoidText: string;
  preferText: string;
  nutrientsToMonitor: CustomNutrientRule[];
  notes: string;
  error?: string;
}

interface Props {
  draft: Profile;
  onChangeDraft: (next: Profile) => void;
  onPersistImmediate: (next: Profile) => void;
}

export default function ProfileBuilderSection({
  draft,
  onChangeDraft,
  onPersistImmediate,
}: Props) {
  const { t } = useTranslation();
  const [editor, setEditor] = useState<CustomEntryEditorState | null>(null);
  const [pendingNutrient, setPendingNutrient] = useState<NutrientMetricKey>('sugar');
  const [pendingOperator, setPendingOperator] = useState<'max' | 'min'>('max');
  const [pendingThreshold, setPendingThreshold] = useState<string>('10');

  const activeAllergies = getEffectiveAllergies(draft);
  const activeDiets = getEffectiveDiets(draft);
  const activeHealth = getEffectiveHealthConditions(draft);
  const customEntries = getCustomProfileEntries(draft);

  const allergyCustom = customEntries.filter((c) => c.category === 'allergy');
  const dietCustom = customEntries.filter((c) => c.category === 'diet');
  const healthCustom = customEntries.filter(
    (c) => c.category === 'health_condition' || c.category === 'nutrition_goal'
  );
  const foodAvoidCustom = customEntries.filter((c) => c.category === 'food_avoid');

  const allergyLabel = (id: AllergenId): { label: string; desc: string } =>
    CORE_ALLERGY_SET.has(id)
      ? { label: t(`profile.allergens.${id}.label`), desc: t(`profile.allergens.${id}.desc`) }
      : { label: t(`profileBuilder.allergies.${id}`), desc: t(`profileBuilder.allergyDescs.${id}`) };

  const dietLabel = (id: DietId): { label: string; desc: string } =>
    CORE_DIET_SET.has(id)
      ? { label: t(`profile.diets.${id}.label`), desc: t(`profile.diets.${id}.desc`) }
      : { label: t(`profileBuilder.diets.${id}`), desc: t(`profileBuilder.dietDescs.${id}`) };

  const healthLabel = (id: HealthId): { label: string; desc: string } =>
    CORE_HEALTH_SET.has(id)
      ? { label: t(`profile.health.${id}.label`), desc: t(`profile.health.${id}.desc`) }
      : { label: t(`profileBuilder.health.${id}`), desc: t(`profileBuilder.healthDescs.${id}`) };

  const openNewEditor = (category: ProfileCategory) => {
    setPendingNutrient('sugar');
    setPendingOperator(NUTRIENT_META.sugar.defaultOperator);
    setPendingThreshold(String(NUTRIENT_META.sugar.defaultThreshold));
    setEditor({
      name: '',
      category,
      avoidText: '',
      preferText: '',
      nutrientsToMonitor: [],
      notes: '',
    });
  };

  const openEditEditor = (entry: CustomProfileEntry) => {
    setPendingNutrient('sugar');
    setPendingOperator(NUTRIENT_META.sugar.defaultOperator);
    setPendingThreshold(String(NUTRIENT_META.sugar.defaultThreshold));
    setEditor({
      id: entry.id,
      name: entry.name,
      category: entry.category,
      avoidText: entry.ingredientsToAvoid.join(', '),
      preferText: entry.ingredientsPreferred.join(', '),
      nutrientsToMonitor: entry.nutrientsToMonitor,
      notes: entry.notes ?? '',
    });
  };

  const addNutrientRuleToEditor = () => {
    if (!editor) return;
    const numeric = Number(pendingThreshold);
    if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100000) {
      setEditor({ ...editor, error: t('profileBuilder.invalidThresholdError') });
      return;
    }
    const filtered = editor.nutrientsToMonitor.filter(
      (r) => !(r.nutrient === pendingNutrient && r.operator === pendingOperator)
    );
    const nextRule: CustomNutrientRule = {
      id: `nr_${pendingNutrient}_${pendingOperator}`,
      nutrient: pendingNutrient,
      operator: pendingOperator,
      threshold: Math.round(numeric * 100) / 100,
      unit: NUTRIENT_META[pendingNutrient].unit,
    };
    setEditor({
      ...editor,
      error: undefined,
      nutrientsToMonitor: [...filtered, nextRule],
    });
  };

  const handleSaveEditor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    const trimmedName = editor.name.trim();
    if (!trimmedName) {
      setEditor({ ...editor, error: t('profileBuilder.nameRequiredError') });
      return;
    }
    const avoided = parseTermListInput(editor.avoidText);
    const preferred = parseTermListInput(editor.preferText);

    try {
      const updated = upsertCustomProfileEntry(draft, {
        id: editor.id,
        name: trimmedName,
        category: editor.category,
        ingredientsToAvoid: avoided,
        ingredientsPreferred: preferred,
        nutrientsToMonitor: editor.nutrientsToMonitor,
        notes: editor.notes.trim() || undefined,
      });
      onChangeDraft(updated);
      onPersistImmediate(updated);
      setEditor(null);
    } catch (err) {
      if (err instanceof Error && err.message === 'DUPLICATE_CUSTOM_ENTRY') {
        setEditor({ ...editor, error: t('profileBuilder.duplicateEntryError') });
        return;
      }
      if (err instanceof Error && err.message === 'CUSTOM_ENTRY_LIMIT_EXCEEDED') {
        setEditor({
          ...editor,
          error: t('profileBuilder.entryLimitError', { max: MAX_CUSTOM_PROFILE_ENTRIES }),
        });
        return;
      }
      setEditor({ ...editor, error: t('profileBuilder.nameRequiredError') });
    }
  };

  const handleDeleteCustom = (entryId: string) => {
    const updated = deleteCustomProfileEntry(draft, entryId);
    onChangeDraft(updated);
    onPersistImmediate(updated);
  };

  return (
    <div className="space-y-6">
      {/* Category A: Food Allergies & Intolerances */}
      <Card className="p-6">
        <SectionTitle
          icon={<ShieldAlert className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('profileBuilder.categoryATitle')}
          subtitle={t('profileBuilder.categoryASubtitle')}
        />

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {PREDEFINED_ALLERGY_IDS.map((id) => {
            const meta = allergyLabel(id);
            return (
              <ToggleTile
                key={id}
                label={meta.label}
                desc={meta.desc}
                selected={activeAllergies.includes(id)}
                onClick={() => onChangeDraft(toggleExtendedAllergy(draft, id))}
              />
            );
          })}
        </div>

        {allergyCustom.length > 0 && (
          <div className="mt-4 space-y-2.5 border-t border-[#ECEFE9] pt-4">
            <p className="text-xs font-bold uppercase tracking-wide text-[#526058]">
              {t('profileBuilder.customEntriesHeading', { count: allergyCustom.length })}
            </p>
            <div className="space-y-2.5">
              {allergyCustom.map((entry) => (
                <CustomEntryCard
                  key={entry.id}
                  entry={entry}
                  onEdit={() => openEditEditor(entry)}
                  onDelete={() => handleDeleteCustom(entry.id)}
                />
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Category B: Dietary Preferences */}
      <Card className="p-6">
        <SectionTitle
          icon={<Leaf className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('profileBuilder.categoryBTitle')}
          subtitle={t('profileBuilder.categoryBSubtitle')}
        />

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {PREDEFINED_DIET_IDS.map((id) => {
            const meta = dietLabel(id);
            return (
              <ToggleTile
                key={id}
                label={meta.label}
                desc={meta.desc}
                selected={activeDiets.includes(id)}
                onClick={() => onChangeDraft(toggleExtendedDiet(draft, id))}
              />
            );
          })}
        </div>

        {dietCustom.length > 0 && (
          <div className="mt-4 space-y-2.5 border-t border-[#ECEFE9] pt-4">
            <p className="text-xs font-bold uppercase tracking-wide text-[#526058]">
              {t('profileBuilder.customEntriesHeading', { count: dietCustom.length })}
            </p>
            <div className="space-y-2.5">
              {dietCustom.map((entry) => (
                <CustomEntryCard
                  key={entry.id}
                  entry={entry}
                  onEdit={() => openEditEditor(entry)}
                  onDelete={() => handleDeleteCustom(entry.id)}
                />
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Category C: Health Conditions */}
      <Card className="p-6">
        <SectionTitle
          icon={<HeartPulse className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('profileBuilder.categoryCTitle')}
          subtitle={t('profileBuilder.categoryCSubtitle')}
        />

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {PREDEFINED_HEALTH_IDS.map((id) => {
            const meta = healthLabel(id);
            return (
              <ToggleTile
                key={id}
                label={meta.label}
                desc={meta.desc}
                selected={activeHealth.includes(id)}
                onClick={() => onChangeDraft(toggleExtendedHealthCondition(draft, id))}
              />
            );
          })}
        </div>

        {healthCustom.length > 0 && (
          <div className="mt-4 space-y-2.5 border-t border-[#ECEFE9] pt-4">
            <p className="text-xs font-bold uppercase tracking-wide text-[#526058]">
              {t('profileBuilder.customEntriesHeading', { count: healthCustom.length })}
            </p>
            <div className="space-y-2.5">
              {healthCustom.map((entry) => (
                <CustomEntryCard
                  key={entry.id}
                  entry={entry}
                  onEdit={() => openEditEditor(entry)}
                  onDelete={() => handleDeleteCustom(entry.id)}
                />
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Unified Custom Entry Action (also lists saved non-allergen foods to avoid) */}
      <Card className="p-6">
        <SectionTitle
          noMargin={foodAvoidCustom.length === 0}
          icon={<SlidersHorizontal className="h-5 w-5 text-[#1E4D3B]" />}
          title={t('profileBuilder.unifiedCustomTitle')}
          subtitle={t('profileBuilder.unifiedCustomSubtitle')}
          action={
            <button
              type="button"
              onClick={() => openNewEditor('allergy')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#1E4D3B] bg-[#EEF5F0] px-3.5 py-2 text-xs font-semibold text-[#1E4D3B] transition hover:bg-[#DFECE3] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>{t('profileBuilder.addCustomUnified')}</span>
            </button>
          }
        />

        {foodAvoidCustom.length > 0 && (
          <div className="mt-4 space-y-2.5 border-t border-[#ECEFE9] pt-4">
            <p className="text-xs font-bold uppercase tracking-wide text-[#526058]">
              {t('profileBuilder.customEntriesHeading', { count: foodAvoidCustom.length })}
            </p>
            <div className="space-y-2.5">
              {foodAvoidCustom.map((entry) => (
                <CustomEntryCard
                  key={entry.id}
                  entry={entry}
                  onEdit={() => openEditEditor(entry)}
                  onDelete={() => handleDeleteCustom(entry.id)}
                />
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Custom Entry Builder Modal */}
      {editor && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="custom-entry-modal-title"
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#DCE2DA] bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="custom-entry-modal-title" className="font-display text-lg font-extrabold text-[#1B2420]">
                  {editor.id ? t('profileBuilder.editCustomTitle') : t('profileBuilder.createCustomTitle')}
                </h3>
                <p className="mt-0.5 text-xs text-[#526058]">{t('profileBuilder.customBuilderSubtitle')}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditor(null)}
                aria-label={t('profileBuilder.cancel')}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#DCE2DA] text-[#526058] hover:bg-[#F3F6F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditor} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-[#1B2420]">
                    {t('profileBuilder.entryNameLabel')}
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={editor.name}
                    onChange={(e) => setEditor({ ...editor, name: e.target.value, error: undefined })}
                    placeholder={t('profileBuilder.entryNamePlaceholder')}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D4DDD6] bg-white px-3.5 py-2 text-sm text-[#1B2420] outline-none focus:border-[#1E4D3B]"
                  />
                  <p className="mt-1 text-[11px] text-[#526058]">{t('profileBuilder.nameOnlyHint')}</p>
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#1B2420]">
                    {t('profileBuilder.entryCategoryLabel')}
                  </label>
                  <select
                    value={editor.category}
                    onChange={(e) =>
                      setEditor({ ...editor, category: e.target.value as ProfileCategory, error: undefined })
                    }
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D4DDD6] bg-white px-3 py-2 text-sm text-[#1B2420] outline-none focus:border-[#1E4D3B]"
                  >
                    {[
                      ...BUILDER_CATEGORIES,
                      ...(editor.category === 'nutrition_goal' ? (['nutrition_goal'] as const) : []),
                    ].map((cat) => (
                      <option key={cat} value={cat}>
                        {t(`profileBuilder.categories.${cat}`)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1B2420]">
                  {t('profileBuilder.avoidIngredientsLabel')}
                </label>
                <input
                  type="text"
                  value={editor.avoidText}
                  onChange={(e) => setEditor({ ...editor, avoidText: e.target.value, error: undefined })}
                  placeholder={t('profileBuilder.avoidIngredientsPlaceholder')}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D4DDD6] bg-white px-3.5 py-2 text-sm text-[#1B2420] outline-none focus:border-[#1E4D3B]"
                />
                <p className="mt-1 text-[11px] text-[#526058]">{t('profileBuilder.commaSeparatedHint')}</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1B2420]">
                  {t('profileBuilder.preferredIngredientsLabel')}
                </label>
                <input
                  type="text"
                  value={editor.preferText}
                  onChange={(e) => setEditor({ ...editor, preferText: e.target.value, error: undefined })}
                  placeholder={t('profileBuilder.preferredIngredientsPlaceholder')}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[#D4DDD6] bg-white px-3.5 py-2 text-sm text-[#1B2420] outline-none focus:border-[#1E4D3B]"
                />
              </div>

              <div className="rounded-xl border border-[#DCE2DA] bg-[#FAF9F6] p-3.5">
                <p className="text-xs font-bold text-[#1B2420]">{t('profileBuilder.nutrientsToMonitorLabel')}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <select
                    value={pendingNutrient}
                    onChange={(e) => {
                      const k = e.target.value as NutrientMetricKey;
                      setPendingNutrient(k);
                      setPendingOperator(NUTRIENT_META[k].defaultOperator);
                      setPendingThreshold(String(NUTRIENT_META[k].defaultThreshold));
                    }}
                    className="min-h-[38px] rounded-lg border border-[#D4DDD6] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1B2420]"
                  >
                    {NUTRITION_GOAL_IDS.map((n) => (
                      <option key={n} value={n}>
                        {t(`profileBuilder.nutrients.${n}.label`)} ({NUTRIENT_META[n].unit})
                      </option>
                    ))}
                  </select>
                  <select
                    value={pendingOperator}
                    onChange={(e) => setPendingOperator(e.target.value === 'min' ? 'min' : 'max')}
                    className="min-h-[38px] rounded-lg border border-[#D4DDD6] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1B2420]"
                  >
                    <option value="max">{t('profileBuilder.operatorMax')}</option>
                    <option value="min">{t('profileBuilder.operatorMin')}</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    step="0.5"
                    value={pendingThreshold}
                    onChange={(e) => setPendingThreshold(e.target.value)}
                    className="min-h-[38px] w-20 rounded-lg border border-[#D4DDD6] bg-white px-2.5 py-1.5 text-xs font-semibold tabular-nums text-[#1B2420]"
                  />
                  <button
                    type="button"
                    onClick={addNutrientRuleToEditor}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[#1E4D3B] bg-[#EEF5F0] px-3 py-1.5 text-xs font-semibold text-[#1E4D3B] hover:bg-[#DFECE3]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t('profileBuilder.addNutrientRule')}</span>
                  </button>
                </div>

                {editor.nutrientsToMonitor.length > 0 && (
                  <div className="mt-2.5 space-y-1.5">
                    {editor.nutrientsToMonitor.map((rule) => (
                      <div
                        key={rule.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#D4DDD6] bg-white px-3 py-1.5 text-xs"
                      >
                        <span className="font-semibold text-[#1B2420]">
                          {t(`profileBuilder.nutrients.${rule.nutrient}.label`)}{' '}
                          {rule.operator === 'max' ? '≤' : '≥'} {rule.threshold} {rule.unit} / 100 g
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditor({
                              ...editor,
                              nutrientsToMonitor: editor.nutrientsToMonitor.filter((r) => r.id !== rule.id),
                            })
                          }
                          className="text-xs font-semibold text-[#B91C1C] hover:underline"
                        >
                          {t('profileBuilder.removeRule')}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1B2420]">
                  {t('profileBuilder.notesLabel')}
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={editor.notes}
                  onChange={(e) => setEditor({ ...editor, notes: e.target.value })}
                  placeholder={t('profileBuilder.notesPlaceholder')}
                  className="mt-1 w-full rounded-xl border border-[#D4DDD6] bg-white px-3.5 py-2 text-sm text-[#1B2420] outline-none focus:border-[#1E4D3B]"
                />
                <p className="mt-1 text-[11px] text-[#526058]">{t('profileBuilder.notesPrivateHint')}</p>
              </div>

              {editor.error && (
                <p className="rounded-xl border border-[#F2C9C5] bg-[#FDF3F2] px-3 py-2 text-xs font-semibold text-[#8F201B]">
                  {editor.error}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditor(null)}
                  className="min-h-[42px] rounded-xl border border-[#D4DDD6] bg-white px-4 py-2 text-xs font-semibold text-[#526058] hover:bg-[#F3F6F4]"
                >
                  {t('profileBuilder.cancel')}
                </button>
                <button
                  type="submit"
                  className="min-h-[42px] rounded-xl bg-[#1E4D3B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#163A2C]"
                >
                  {editor.id ? t('profileBuilder.saveEntryChanges') : t('profileBuilder.saveNewEntry')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
