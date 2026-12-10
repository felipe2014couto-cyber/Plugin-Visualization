import React, { useEffect, useState } from 'react';
import type { PiPointValue } from '../../pi/piDataSource';
import type { PiPointBinding } from '../../pi/piPointBinding';
import {
  getValueVisualOptions,
  type ValueElement,
  type ValueVisualOptions,
} from '../createValue';
import type { ValueRuntimeState } from '../runtime/valueRuntime';
import { evaluateMultistate, getMultistateColor } from '../multistate';
import { getSmartContrastTextColor, isRedBackground, isLightBackground } from '../contrast';

type ValueLoadState =
  | { status: 'loading' }
  | { status: 'success'; result: PiPointValue }
  | { status: 'error'; result?: PiPointValue };

export interface ValueElementViewProps {
  element: ValueElement;
  loadValue?: (binding: PiPointBinding) => Promise<PiPointValue>;
  runtimeState?: ValueRuntimeState;
  label?: string;
  sourceValue?: unknown;
  bgSourceValue?: unknown;
  cardBgColor?: string;
}

export const ValueElementView = React.memo(function ValueElementView({ element, loadValue, runtimeState, label, sourceValue, bgSourceValue, cardBgColor }: ValueElementViewProps) {
  const [state, setState] = useState<ValueLoadState>({ status: 'loading' });
  const { binding } = element.properties;

  useEffect(() => {
    if (runtimeState) {
      return;
    }
    let active = true;
    setState({ status: 'loading' });

    (binding && loadValue ? loadValue(binding) : Promise.reject(new Error('Consulta PI indisponível')))
      .then((result) => {
        if (active) {
          setState({ status: 'success', result });
        }
      })
      .catch(() => {
        if (active) {
          setState({ status: 'error' });
        }
      });

    return () => {
      active = false;
    };
  }, [binding, binding?.dataSourceUid, binding?.serverPath, binding?.pointName, loadValue, runtimeState]);

  const visual = getValueVisualOptions(element.properties);
  const currentState = runtimeState ?? state;
  const isCalculation = !element.properties.binding && !!element.properties.calculationId;
  const lines = getValueLines(currentState, visual, label ?? binding?.pointName ?? '', isCalculation, element.width, element.properties.engineeringUnit);
  const runtimeVal = getRuntimeValue(runtimeState ?? state);
  const isPiVision = element.properties._piVisionSquareBackground === true || element.properties._piVisionPreserveFontSize === true;

  const isZeroAlphaRgba = typeof visual.backgroundColor === 'string' &&
    /^rgba\(\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*(?:0|0\.0+)\s*\)$/i.test(visual.backgroundColor.trim());
  const isExplicitTransparent = element.properties._piVisionExplicitTransparent === true ||
    isZeroAlphaRgba ||
    visual.backgroundColor === 'none';

  const defaultBg = isPiVision && !isExplicitTransparent && (!visual.backgroundColor || visual.backgroundColor === 'transparent')
    ? '#000000'
    : (isExplicitTransparent ? 'transparent' : (visual.backgroundColor || 'transparent'));
  const bgColor = getMultistateColor(runtimeVal, element.properties.backgroundMultistate, defaultBg, bgSourceValue);
  const isBgTransparent = isExplicitTransparent || bgColor === 'transparent' || isZeroAlphaRgba || bgColor === 'none';

  const isColorBlack = !visual.color || visual.color === '#000000' || visual.color === '#000' || visual.color === 'rgba(0,0,0,1)';
  const isColorBlue = visual.color === '#0000ff' || visual.color === 'blue' || visual.color === 'rgba(0,0,255,1)';
  const isUnreadableDark = isColorBlack || isColorBlue;
  const normalMultistateColor = element.properties.multistate?.enabled && element.properties.multistate.rules.length > 0
    ? element.properties.multistate.rules[0].color
    : undefined;

  // Fundo efetivo atras do texto: fundo do proprio elemento ou do cartao envolvente
  const effectiveBg = (!isBgTransparent && bgColor) ? bgColor : cardBgColor;
  let baseTextColor: string;
  if (isPiVision) {
    if (element.properties._piVisionExplicitTransparent === true) {
      baseTextColor = visual.color;
    } else if (normalMultistateColor) {
      baseTextColor = normalMultistateColor;
    } else if (isUnreadableDark) {
      baseTextColor = '#00ff00';
    } else {
      baseTextColor = getSmartContrastTextColor(effectiveBg, visual.color);
    }
  } else if (isColorBlack && normalMultistateColor) {
    baseTextColor = normalMultistateColor;
  } else {
    baseTextColor = getSmartContrastTextColor(effectiveBg, visual.color);
  }
  let textColor = getMultistateColor(runtimeVal, element.properties.multistate, baseTextColor, sourceValue);
  if (effectiveBg && isRedBackground(effectiveBg)) {
    textColor = '#ffffff';
  } else if (effectiveBg && isLightBackground(effectiveBg) && isLightBackground(textColor) && textColor !== '#000000') {
    textColor = '#000000';
  }
  const textX = getTextX(element, visual.textAlign);
  const textAnchor = visual.textAlign === 'left' ? 'start' : visual.textAlign === 'right' ? 'end' : 'middle';
  const responsiveFontSize = element.properties._piVisionPreserveFontSize === true
    ? visual.fontSize
    : getResponsiveFontSize(element, visual.fontSize, lines);
  const textBlink = evaluateMultistate(runtimeVal, element.properties.multistate, sourceValue)?.rule.blink === true;
  const bgBlink = evaluateMultistate(runtimeVal, element.properties.backgroundMultistate, bgSourceValue)?.rule.blink === true;
  return (
    <g
      data-testid={`display-element-${element.id}`}
      data-element-id={element.id}
      data-element-type={element.type}
      style={{ cursor: 'move' }}
    >
      <rect
        x={element.x}
        y={element.y}
        width={element.width}
        height={element.height}
        rx={element.properties._piVisionSquareBackground === true ? 0 : 14}
        fill={isBgTransparent ? 'transparent' : bgColor}
        fillOpacity={isBgTransparent ? 0 : 1}
        stroke="none"
        strokeWidth={0}
        data-testid={`value-background-${element.id}`}
        data-element-id={element.id}
        data-element-type={element.type}
        pointerEvents="all"
      >
        {bgBlink && <animate attributeName="opacity" values="1;0;1" dur="0.8s" repeatCount="indefinite" />}
      </rect>
      <text
        x={textX}
        y={element.y + element.height / 2 - ((lines.length - 1) * responsiveFontSize * 0.6)}
        fill={textColor}
        fontSize={responsiveFontSize}
        textAnchor={textAnchor}
        dominantBaseline="middle"
        data-testid={`display-value-${element.id}`}
        data-element-id={element.id}
        data-element-type={element.type}
        pointerEvents="none"
      >
        {textBlink && <animate attributeName="opacity" values="1;0;1" dur="0.8s" repeatCount="indefinite" />}
        {lines.map((line, index) => <tspan key={`${line}-${index}`} x={textX} dy={index === 0 ? 0 : responsiveFontSize * 1.2}>{line}</tspan>)}
      </text>
    </g>
  );
});

function getRuntimeValue(state: ValueLoadState | ValueRuntimeState): unknown {
  return state.status === 'loading' ? undefined : state.result?.value;
}

function getValueLines(
  state: ValueLoadState | ValueRuntimeState,
  visual: ValueVisualOptions,
  pointName: string,
  isCalculation = false,
  elementWidth = 100,
  fallbackUnit?: string,
): string[] {
  let valueText: string;
  const result = state.status === 'loading' ? undefined : state.result;
  switch (state.status) {
    case 'loading':
      valueText = '...';
      break;
    case 'error':
      valueText = state.result ? formatValue(state.result.value, visual) || 'Bad' : 'Bad';
      break;
    case 'success':
      valueText = formatValue(state.result.value, visual);
      break;
  }
  const unit = result?.unit || (result ? fallbackUnit : undefined);
  const lines: string[] = [];
  const label = visual.labelMode === 'custom' && visual.customLabel.trim() ? visual.customLabel : pointName;
  if (visual.showTagName) {
    lines.push(label);
  }
  if (visual.showValue) {
    if (valueText === 'Calc Failed' && elementWidth < 100) {
      lines.push('Calc', 'Failed');
    } else {
      lines.push(visual.showUnit && unit ? `${valueText} ${unit}` : valueText);
    }
  } else if (visual.showUnit && unit) {
    lines.push(unit);
  }
  if (visual.showTimestamp) {
    if (result?.timestamp) {
      lines.push(formatTimestamp(result.timestamp));
    } else if (isCalculation && state.status !== 'loading') {
      lines.push(formatTimestamp(new Date().toISOString()));
    }
  }
  return lines.length > 0 ? lines : [''];
}

function formatTimestamp(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : date.toLocaleString('pt-BR');
}

export function formatValue(value: unknown, visual: ValueVisualOptions = getValueVisualOptions({})): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if ('Name' in rec && rec.Name !== undefined) return String(rec.Name);
    if ('name' in rec && rec.name !== undefined) return String(rec.name);
    if ('text' in rec && rec.text !== undefined) return String(rec.text);
    if ('Text' in rec && rec.Text !== undefined) return String(rec.Text);
    if ('State' in rec && rec.State !== undefined) return String(rec.State);
    if ('state' in rec && rec.state !== undefined) return String(rec.state);
    if ('Value' in rec && rec.Value !== undefined) return formatValue(rec.Value, visual);
    if ('value' in rec && rec.value !== undefined) return formatValue(rec.value, visual);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (visual.decimals !== null && visual.decimals !== undefined) {
      return value.toFixed(visual.decimals);
    }
    const str = String(value);
    const dotIndex = str.indexOf('.');
    if (dotIndex >= 0 && str.length - dotIndex - 1 > 2) {
      const rounded = Math.round(value * 100) / 100;
      return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
    }
    return str;
  }
  return String(value);
}

function getTextX(element: ValueElement, textAlign: ValueVisualOptions['textAlign']): number {
  switch (textAlign) {
    case 'left':
      return element.x + 8;
    case 'right':
      return element.x + element.width - 8;
    case 'center':
      return element.x + element.width / 2;
  }
}

/**
 * PI Vision lets the reading use the available area, but never lets it spill
 * out of the element.  The configured size remains the reference size; the
 * two fit limits only reduce it when the content would not fit.
 */
function getResponsiveFontSize(element: ValueElement, configuredSize: number, lines: readonly string[]): number {
  const horizontalPadding = 16;
  const verticalPadding = 12;
  const longestLineLength = Math.max(1, ...lines.map((line) => line.length));
  const lineCount = Math.max(1, lines.length);
  const areaScale = Math.sqrt((element.width * element.height) / (120 * 40));
  const preferredSize = configuredSize * Math.min(3, Math.max(0.55, areaScale));
  const widthLimit = Math.max(1, element.width - horizontalPadding) / (longestLineLength * 0.6);
  const heightLimit = Math.max(1, element.height - verticalPadding) / (lineCount * 1.2);

  return Math.max(8, Math.min(96, preferredSize, widthLimit, heightLimit));
}
