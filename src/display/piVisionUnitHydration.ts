import type { DisplayDocument } from './displayDocument';
import type { DisplayElement } from './displayElement';
import { VALUE_TYPE } from './createValue';
import { GAUGE_TYPE } from './createGauge';
import { BAR_TYPE } from './createBar';
import { GROUP_TYPE } from './createGroup';
import { TABLE_TYPE } from './createTable';
import { BAR_CHART_TYPE } from './createBarChart';
import { resolvePiEngineeringUnits } from '../pi/piDataSource';
import { isPiPointBinding, piBindingResultKey, type PiPointBinding } from '../pi/piPointBinding';

export type EngineeringUnitResolver = (bindings: readonly PiPointBinding[]) => Promise<Map<string, string>>;

interface ItemWithBinding {
  binding?: unknown;
  engineeringUnit?: string;
}

function collectBindings(elements: readonly DisplayElement[], collected: PiPointBinding[]): void {
  for (const element of elements) {
    const props = element.properties as Record<string, unknown>;
    if (element.type === GROUP_TYPE && Array.isArray(props.elements)) {
      collectBindings(props.elements as DisplayElement[], collected);
      continue;
    }
    if (
      (element.type === VALUE_TYPE || element.type === GAUGE_TYPE || element.type === BAR_TYPE)
      && !props.engineeringUnit
      && isPiPointBinding(props.binding)
    ) {
      collected.push(props.binding);
      continue;
    }
    if ((element.type === TABLE_TYPE || element.type === BAR_CHART_TYPE) && Array.isArray(props.items)) {
      for (const item of props.items as ItemWithBinding[]) {
        if (!item?.engineeringUnit && isPiPointBinding(item?.binding)) {
          collected.push(item.binding);
        }
      }
    }
  }
}

function applyUnitsToElements(
  elements: readonly DisplayElement[],
  units: ReadonlyMap<string, string>,
): { elements: DisplayElement[]; changed: boolean } {
  let anyChanged = false;
  const nextElements = elements.map((element) => {
    const props = element.properties as Record<string, unknown>;
    if (element.type === GROUP_TYPE && Array.isArray(props.elements)) {
      const childResult = applyUnitsToElements(props.elements as DisplayElement[], units);
      if (!childResult.changed) {
        return element;
      }
      anyChanged = true;
      return {
        ...element,
        properties: { ...props, elements: childResult.elements },
      };
    }

    if (
      (element.type === VALUE_TYPE || element.type === GAUGE_TYPE || element.type === BAR_TYPE)
      && !props.engineeringUnit
      && isPiPointBinding(props.binding)
    ) {
      const unit = units.get(piBindingResultKey(props.binding));
      if (!unit) {
        return element;
      }
      anyChanged = true;
      return {
        ...element,
        properties: { ...props, engineeringUnit: unit },
      };
    }

    if ((element.type === TABLE_TYPE || element.type === BAR_CHART_TYPE) && Array.isArray(props.items)) {
      let itemsChanged = false;
      const nextItems = (props.items as ItemWithBinding[]).map((item) => {
        if (item?.engineeringUnit || !isPiPointBinding(item?.binding)) {
          return item;
        }
        const unit = units.get(piBindingResultKey(item.binding));
        if (!unit) {
          return item;
        }
        itemsChanged = true;
        return { ...item, engineeringUnit: unit };
      });
      if (!itemsChanged) {
        return element;
      }
      anyChanged = true;
      return {
        ...element,
        properties: { ...props, items: nextItems },
      };
    }

    return element;
  });
  return { elements: nextElements, changed: anyChanged };
}

/**
 * Hydrates missing engineering units onto converted PI Vision elements using
 * PI AF attribute UOMs and underlying PI Point EngineeringUnits metadata.
 */
export async function hydrateConvertedDisplayUnits(
  document: DisplayDocument,
  resolveUnits: EngineeringUnitResolver = resolvePiEngineeringUnits,
): Promise<DisplayDocument> {
  const bindings: PiPointBinding[] = [];
  collectBindings(document.elements, bindings);
  if (bindings.length === 0) {
    return document;
  }

  let units: Map<string, string>;
  try {
    units = await resolveUnits(bindings);
  } catch {
    return document;
  }
  if (!units || units.size === 0) {
    return document;
  }

  const { elements, changed } = applyUnitsToElements(document.elements, units);
  return changed ? { ...document, elements } : document;
}
