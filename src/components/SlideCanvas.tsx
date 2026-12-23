import React from 'react';
import { RenderedSlide, wrapText } from '../slides';
import { ICON_LIBRARY } from '../slideIcons';

interface SlideCanvasProps {
  slide: RenderedSlide;
  className?: string;
}

export default function SlideCanvas({ slide, className = '' }: SlideCanvasProps) {
  return (
    <svg
      viewBox="0 0 960 540"
      className={`block w-full h-auto select-none ${className}`}
      style={{ background: '#' + slide.background }}
    >
      {slide.primitives.map((el, i) => {
        if (el.kind === 'rect') {
          return (
            <rect
              key={i}
              x={el.x}
              y={el.y}
              width={el.w}
              height={el.h}
              rx={el.radius || 0}
              fill={el.fill ? '#' + el.fill : 'none'}
              stroke={el.stroke ? '#' + el.stroke : 'none'}
              strokeWidth={el.strokeWidth || 0}
              opacity={el.opacity}
            />
          );
        }

        if (el.kind === 'circle') {
          return (
            <circle
              key={i}
              cx={el.cx}
              cy={el.cy}
              r={el.r}
              fill={el.fill ? '#' + el.fill : 'none'}
              stroke={el.stroke ? '#' + el.stroke : 'none'}
              strokeWidth={el.strokeWidth || 0}
              opacity={el.opacity}
            />
          );
        }

        if (el.kind === 'diamond') {
          const mx = el.x + el.w / 2;
          const my = el.y + el.h / 2;
          const pts = `${mx},${el.y} ${el.x + el.w},${my} ${mx},${el.y + el.h} ${el.x},${my}`;
          return (
            <polygon
              key={i}
              points={pts}
              fill={'#' + el.fill}
              stroke={el.stroke ? '#' + el.stroke : 'none'}
              strokeWidth={el.strokeWidth || 0}
            />
          );
        }

        if (el.kind === 'arrow') {
          const dx = el.x2 - el.x1;
          const dy = el.y2 - el.y1;
          const len = Math.hypot(dx, dy) || 1;
          const ux = dx / len;
          const uy = dy / len;
          const headLen = 8;
          const headHalf = 4.5;
          const bx = el.x2 - ux * headLen;
          const by = el.y2 - uy * headLen;
          const p1x = bx - uy * headHalf;
          const p1y = by + ux * headHalf;
          const p2x = bx + uy * headHalf;
          const p2y = by - ux * headHalf;
          return (
            <g key={i}>
              <line
                x1={el.x1}
                y1={el.y1}
                x2={bx}
                y2={by}
                stroke={'#' + el.color}
                strokeWidth={el.strokeWidth || 2}
                strokeLinecap="round"
                strokeDasharray={el.dashed ? '5 4' : undefined}
              />
              <polygon points={`${el.x2},${el.y2} ${p1x},${p1y} ${p2x},${p2y}`} fill={'#' + el.color} />
            </g>
          );
        }

        if (el.kind === 'icon') {
          const def = ICON_LIBRARY[el.name] || ICON_LIBRARY.target;
          const scale = el.size / 24;
          return (
            <g
              key={i}
              transform={`translate(${el.x},${el.y}) scale(${scale})`}
              fill="none"
              stroke={'#' + el.color}
              strokeWidth={1.9}
              strokeLinecap="round"
              strokeLinejoin="round"
              dangerouslySetInnerHTML={{ __html: def.elements.join('') }}
            />
          );
        }

        if (el.kind === 'text') {
          const maxUnits = Math.max(4, Math.floor(el.w / (el.size * 1.02)));
          const lh = el.size * (el.lineHeight || 1.35);
          const maxLines = Math.max(1, Math.floor((el.h + lh * 0.25) / lh));
          const lines = wrapText(el.text, maxUnits, maxLines);
          if (!lines.length) return null;

          const anchor = el.align === 'center' ? 'middle' : el.align === 'right' ? 'end' : 'start';
          const tx = el.align === 'center' ? el.x + el.w / 2 : el.align === 'right' ? el.x + el.w : el.x;
          const blockH = lines.length * lh;
          let startY = el.y + el.size;
          if (el.valign === 'middle') startY = el.y + (el.h - blockH) / 2 + el.size * 0.88;
          else if (el.valign === 'bottom') startY = el.y + el.h - blockH + el.size * 0.88;

          return (
            <text
              key={i}
              textAnchor={anchor}
              fontFamily={el.font || 'Microsoft YaHei, PingFang SC, sans-serif'}
              fontSize={el.size}
              fontWeight={el.bold ? 700 : 400}
              fill={'#' + el.color}
            >
              {lines.map((line, li) => (
                <tspan key={li} x={tx} y={startY + li * lh}>
                  {line}
                </tspan>
              ))}
            </text>
          );
        }

        if (el.kind === 'table') {
          const cols = Math.max(1, el.headers.length);
          const colWidths = el.headers.map((_, ci) =>
            cols === 1 ? el.w : ci === 0 ? el.w * 0.22 : (el.w * 0.78) / (cols - 1),
          );
          const totalRows = el.rows.length + 1;
          const rowH = Math.max(30, el.h / totalRows);
          const actualH = rowH * totalRows;

          let headerX = el.x;
          return (
            <g key={i}>
              <rect
                x={el.x}
                y={el.y}
                width={el.w}
                height={actualH}
                rx={8}
                fill={'#' + el.rowBg}
                stroke={'#' + el.borderColor}
                strokeWidth={1}
              />
              <rect x={el.x} y={el.y} width={el.w} height={rowH} rx={8} fill={'#' + el.headerBg} />
              <rect x={el.x} y={el.y + rowH - 8} width={el.w} height={8} fill={'#' + el.headerBg} />

              {el.headers.map((h, ci) => {
                const cw = colWidths[ci];
                const curX = headerX;
                headerX += cw;
                return (
                  <text
                    key={`h-${ci}`}
                    x={curX + 12}
                    y={el.y + rowH / 2 + 4.5}
                    fontFamily={el.font || 'Microsoft YaHei, sans-serif'}
                    fontSize={12}
                    fontWeight={700}
                    fill={'#' + el.headerColor}
                  >
                    {wrapText(h, Math.floor((cw - 20) / 12), 1)[0] || ''}
                  </text>
                );
              })}

              {el.rows.map((row, ri) => {
                const ry = el.y + (ri + 1) * rowH;
                let cellX = el.x;
                return (
                  <g key={`r-${ri}`}>
                    {ri % 2 === 1 && (
                      <rect x={el.x + 1} y={ry} width={el.w - 2} height={rowH} fill={'#' + el.altRowBg} />
                    )}
                    <line
                      x1={el.x}
                      y1={ry}
                      x2={el.x + el.w}
                      y2={ry}
                      stroke={'#' + el.borderColor}
                      strokeWidth={0.9}
                    />
                    {el.headers.map((_, ci) => {
                      const cw = colWidths[ci];
                      const curX = cellX;
                      cellX += cw;
                      const cellText = row[ci] || '';
                      const isWarn = /高风险|缺失|异常|不通过|超标|隐患|待验证/.test(cellText);
                      const isGood = /通过|达标|满足|推荐|领先|完成/.test(cellText);
                      const isHi = el.highlightCol === ci;
                      const color = isWarn
                        ? el.warnColor
                        : isGood
                          ? el.goodColor
                          : isHi
                            ? el.accentColor
                            : el.textColor;
                      const wrapped = wrapText(cellText, Math.max(4, Math.floor((cw - 20) / 11)), 2);
                      const lh = 14.5;
                      const startY = ry + (rowH - wrapped.length * lh) / 2 + 11.5;

                      return (
                        <g key={`c-${ri}-${ci}`}>
                          {ci > 0 && (
                            <line
                              x1={curX}
                              y1={ry}
                              x2={curX}
                              y2={ry + rowH}
                              stroke={'#' + el.borderColor}
                              strokeWidth={0.7}
                            />
                          )}
                          {isHi && (
                            <rect
                              x={curX + 0.5}
                              y={ry + 0.5}
                              width={cw - 1}
                              height={rowH - 1}
                              fill={'#' + el.accentColor}
                              opacity={0.06}
                            />
                          )}
                          <text
                            fontFamily={el.font || 'Microsoft YaHei, sans-serif'}
                            fontSize={11.2}
                            fontWeight={ci === 0 || isHi || isWarn || isGood ? 700 : 400}
                            fill={'#' + color}
                          >
                            {wrapped.map((line, li) => (
                              <tspan key={li} x={curX + 12} y={startY + li * lh}>
                                {line}
                              </tspan>
                            ))}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                );
              })}
            </g>
          );
        }

        return null;
      })}
    </svg>
  );
}
