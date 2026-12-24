export default () => {
const L = 24, W = 712, sx = 56, cA = 40, nA = 84, cB = 388, nB = 432, gx = 88;
const edge = 'var(--cds-chart-axis)', rule = 'var(--cds-chart-grid)', ink = 'var(--cds-text-primary)', quiet = 'var(--cds-text-secondary)', warn = 'var(--cds-chart-status-warning)', good = 'var(--cds-chart-status-good)';
const ys = 88, hBig = 106, hSmall = 88, b1 = 116, b2 = b1 + hBig + 72, b3 = b2 + hBig + 72, b4 = b3 + hBig + 72, b5 = b4 + hSmall + 72;
const g1 = b1 + hBig + 36, g2 = b2 + hBig + 36, g3 = b3 + hBig + 36, g4 = b4 + hSmall + 36, g5 = b5 + hSmall + 36;
const band = (y0, h) => <g><rect x={L} y={y0} width={W} height={h} rx='8' fill='none' stroke={edge} strokeWidth='1.25'/><line x1={L + 16} x2={L + W - 16} y1={y0 + 34} y2={y0 + 34} stroke={rule}/></g>;
const gate = yc => <polygon points={`${sx - 16},${yc} ${sx},${yc - 16} ${sx + 16},${yc} ${sx},${yc + 16}`} fill='none' stroke={edge} strokeWidth='1.25'/>;
const chip = (x, y0, w, c, tint) => <rect x={x} y={y0} width={w} height='18' rx='9' fill={tint ? c : 'none'} fillOpacity={tint ? 0.12 : 1} stroke={c} strokeWidth='1.25'/>;
const down = (y1, y2) => <path d={`M${sx} ${y1}V${y2}`} markerEnd='url(#ruta-arrow)'/>;
return <svg viewBox='0 0 760 980' role='img' aria-label='La Fase 1 permite vender con limitaciones; la Fase 5 deja el producto listo' fontSize='12.5'>
<defs><marker id='ruta-arrow' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='6' markerHeight='6' orient='auto-start-reverse'><path d='M0 0L10 5L0 10z' fill={edge}/></marker></defs>
<text data-claude-text-id='title' x={L} y='34' fontSize='15' fontWeight='600' fill={ink}>La Fase 1 permite vender con limitaciones; la Fase 5 deja el producto listo</text>
<text data-claude-text-id='subtitle' x={L} y='54' fontSize='11.5' fill={quiet}>Cada puerta exige evidencia antes de la fase siguiente · esfuerzo total: 49 a 70 semanas-persona</text>
<g data-claude-anchor='conectores' fill='none' stroke={edge} strokeWidth='1.25'>{down(ys + 6, b1)}{down(b1 + hBig, g1 - 16)}{down(g1 + 16, b2)}{down(b2 + hBig, g2 - 16)}{down(g2 + 16, b3)}{down(b3 + hBig, g3 - 16)}{down(g3 + 16, b4)}{down(b4 + hSmall, g4 - 16)}{down(g4 + 16, b5)}{down(b5 + hSmall, g5 - 16)}</g>
<g data-claude-anchor='inicio'><circle cx={sx} cy={ys} r='6' fill={edge}/><text data-claude-text-id='hoy' x={gx} y={ys + 4} fontSize='13' fontWeight='600' fill={ink}>Hoy</text>{chip(122, ys - 9, 156, edge, false)}<text data-claude-text-id='estado-hoy' x='200' y={ys + 4} textAnchor='middle' fontSize='11.5' fontWeight='600' fill={ink}>MVP EN DESARROLLO</text></g>
<g data-claude-anchor='fase-1'>{band(b1, hBig)}
<text data-claude-text-id='f1-nombre' x={cA} y={b1 + 22} fontSize='13' fontWeight='600' fill={ink}>Fase 1 · Correcciones críticas</text>
<text data-claude-text-id='f1-esfuerzo' x={L + W - 16} y={b1 + 22} textAnchor='end' fontSize='11.5' fill={quiet}>10–15 semanas-persona · 6 a 8 de calendario</text>
<text data-claude-text-id='t11-id' x={cA} y={b1 + 54} fontWeight='600' fill={quiet}>T1.1</text><text data-claude-text-id='t11' x={nA} y={b1 + 54} fill={ink}>Proteger main y publicar versiones</text>
<text data-claude-text-id='t12-id' x={cA} y={b1 + 72} fontWeight='600' fill={quiet}>T1.2</text><text data-claude-text-id='t12' x={nA} y={b1 + 72} fill={ink}>Probar cada tipo en TesteCF</text>
<text data-claude-text-id='t13-id' x={cA} y={b1 + 90} fontWeight='600' fill={quiet}>T1.3</text><text data-claude-text-id='t13' x={nA} y={b1 + 90} fill={ink}>Flujos E41, E43 y E47</text>
<text data-claude-text-id='t14-id' x={cB} y={b1 + 54} fontWeight='600' fill={quiet}>T1.4</text><text data-claude-text-id='t14' x={nB} y={b1 + 54} fill={ink}>Pantallas de contingencia</text>
<text data-claude-text-id='t15-id' x={cB} y={b1 + 72} fontWeight='600' fill={quiet}>T1.5</text><text data-claude-text-id='t15' x={nB} y={b1 + 72} fill={ink}>Reescribir el estado del producto</text>
<text data-claude-text-id='t16-id' x={cB} y={b1 + 90} fontWeight='600' fill={quiet}>T1.6</text><text data-claude-text-id='t16' x={nB} y={b1 + 90} fill={ink}>Proteger registros al cerrar una empresa</text>
</g>
<g data-claude-anchor='puerta-1'>{gate(g1)}<text data-claude-text-id='p1-nombre' x={gx} y={g1 - 4} fontSize='13' fontWeight='600' fill={ink}>Puerta 1</text>{chip(160, g1 - 17, 256, warn, true)}<text data-claude-text-id='p1-estado' x='288' y={g1 - 4} textAnchor='middle' fontSize='11.5' fontWeight='600' fill={ink}>COMERCIALIZABLE CON LIMITACIONES</text><text data-claude-text-id='p1-criterio' x={gx} y={g1 + 18} fontSize='11.5' fill={quiet}>TrackID aceptado por tipo en TesteCF, contingencia de extremo a extremo y versiones publicadas</text></g>
<g data-claude-anchor='fase-2'>{band(b2, hBig)}
<text data-claude-text-id='f2-nombre' x={cA} y={b2 + 22} fontSize='13' fontWeight='600' fill={ink}>Fase 2 · Cumplimiento fiscal y normativo</text>
<text data-claude-text-id='f2-esfuerzo' x={L + W - 16} y={b2 + 22} textAnchor='end' fontSize='11.5' fill={quiet}>13–17 semanas-persona</text>
<text data-claude-text-id='t21-id' x={cA} y={b2 + 54} fontWeight='600' fill={quiet}>T2.1</text><text data-claude-text-id='t21' x={nA} y={b2 + 54} fill={ink}>POS: e-CF fuera de línea</text>
<text data-claude-text-id='t22-id' x={cA} y={b2 + 72} fontWeight='600' fill={quiet}>T2.2</text><text data-claude-text-id='t22' x={nA} y={b2 + 72} fill={ink}>Reenvío cronológico tras contingencia</text>
<text data-claude-text-id='t23-id' x={cA} y={b2 + 90} fontWeight='600' fill={quiet}>T2.3</text><text data-claude-text-id='t23' x={nA} y={b2 + 90} fill={ink}>Prevalidar formatos y completar el IT-1</text>
<text data-claude-text-id='t24-id' x={cB} y={b2 + 54} fontWeight='600' fill={quiet}>T2.4</text><text data-claude-text-id='t24' x={nB} y={b2 + 54} fill={ink}>Alquileres, RST y percepción de ITBIS</text>
<text data-claude-text-id='t25-id' x={cB} y={b2 + 72} fontWeight='600' fill={quiet}>T2.5</text><text data-claude-text-id='t25' x={nB} y={b2 + 72} fill={ink}>Detalles del e-CF y dispensa 607/608</text>
<text data-claude-text-id='t26-id' x={cB} y={b2 + 90} fontWeight='600' fill={quiet}>T2.6</text><text data-claude-text-id='t26' x={nB} y={b2 + 90} fill={ink}>Pruebas de estados financieros</text>
</g>
<g data-claude-anchor='puerta-2'>{gate(g2)}<text data-claude-text-id='p2-nombre' x={gx} y={g2 - 4} fontSize='13' fontWeight='600' fill={ink}>Puerta 2</text><text data-claude-text-id='p2-criterio' x={gx} y={g2 + 18} fontSize='11.5' fill={quiet}>Formatos prevalidados, POS fuera de línea y regímenes de la Ley 30-26 implementados</text></g>
<g data-claude-anchor='fase-3'>{band(b3, hBig)}
<text data-claude-text-id='f3-nombre' x={cA} y={b3 + 22} fontSize='13' fontWeight='600' fill={ink}>Fase 3 · Robustecimiento tecnológico</text>
<text data-claude-text-id='f3-esfuerzo' x={L + W - 16} y={b3 + 22} textAnchor='end' fontSize='11.5' fill={quiet}>10–15 semanas-persona</text>
<text data-claude-text-id='t31-id' x={cA} y={b3 + 54} fontWeight='600' fill={quiet}>T3.1</text><text data-claude-text-id='t31' x={nA} y={b3 + 54} fill={ink}>Perfilar y medir la venta del POS</text>
<text data-claude-text-id='t32-id' x={cA} y={b3 + 72} fontWeight='600' fill={quiet}>T3.2</text><text data-claude-text-id='t32' x={nA} y={b3 + 72} fill={ink}>Prueba de penetración externa</text>
<text data-claude-text-id='t33-id' x={cA} y={b3 + 90} fontWeight='600' fill={quiet}>T3.3</text><text data-claude-text-id='t33' x={nA} y={b3 + 90} fill={ink}>Transacciones sin HTTP; rechazar DOCTYPE</text>
<text data-claude-text-id='t34-id' x={cB} y={b3 + 54} fontWeight='600' fill={quiet}>T3.4</text><text data-claude-text-id='t34' x={nB} y={b3 + 54} fill={ink}>Dependencias y avisos automáticos</text>
<text data-claude-text-id='t35-id' x={cB} y={b3 + 72} fontWeight='600' fill={quiet}>T3.5</text><text data-claude-text-id='t35' x={nB} y={b3 + 72} fill={ink}>Infraestructura como código y simulacro</text>
<text data-claude-text-id='t36-id' x={cB} y={b3 + 90} fontWeight='600' fill={quiet}>T3.6</text><text data-claude-text-id='t36' x={nB} y={b3 + 90} fill={ink}>Limpiar costeo y unificar flujos</text>
</g>
<g data-claude-anchor='puerta-3'>{gate(g3)}<text data-claude-text-id='p3-nombre' x={gx} y={g3 - 4} fontSize='13' fontWeight='600' fill={ink}>Puerta 3</text><text data-claude-text-id='p3-criterio' x={gx} y={g3 + 18} fontSize='11.5' fill={quiet}>Pentest sin hallazgos altos ni críticos; carga y recuperación medidas</text></g>
<g data-claude-anchor='fase-4'>{band(b4, hSmall)}
<text data-claude-text-id='f4-nombre' x={cA} y={b4 + 22} fontSize='13' fontWeight='600' fill={ink}>Fase 4 · Maduración del producto</text>
<text data-claude-text-id='f4-esfuerzo' x={L + W - 16} y={b4 + 22} textAnchor='end' fontSize='11.5' fill={quiet}>11–16 semanas-persona</text>
<text data-claude-text-id='t41-id' x={cA} y={b4 + 54} fontWeight='600' fill={quiet}>T4.1</text><text data-claude-text-id='t41' x={nA} y={b4 + 54} fill={ink}>API pública y webhooks firmados</text>
<text data-claude-text-id='t42-id' x={cA} y={b4 + 72} fontWeight='600' fill={quiet}>T4.2</text><text data-claude-text-id='t42' x={nA} y={b4 + 72} fill={ink}>Azul, CardNet y extractos bancarios</text>
<text data-claude-text-id='t43-id' x={cB} y={b4 + 54} fontWeight='600' fill={quiet}>T4.3</text><text data-claude-text-id='t43' x={nB} y={b4 + 54} fill={ink}>Pruebas de uso con usuarios locales</text>
<text data-claude-text-id='t44-id' x={cB} y={b4 + 72} fontWeight='600' fill={quiet}>T4.4</text><text data-claude-text-id='t44' x={nB} y={b4 + 72} fill={ink}>Costeo FIFO por lotes</text>
</g>
<g data-claude-anchor='puerta-4'>{gate(g4)}<text data-claude-text-id='p4-nombre' x={gx} y={g4 - 4} fontSize='13' fontWeight='600' fill={ink}>Puerta 4</text><text data-claude-text-id='p4-criterio' x={gx} y={g4 + 18} fontSize='11.5' fill={quiet}>Un integrador externo usa la API y el cobro se concilia con un banco local</text></g>
<g data-claude-anchor='fase-5'>{band(b5, hSmall)}
<text data-claude-text-id='f5-nombre' x={cA} y={b5 + 22} fontSize='13' fontWeight='600' fill={ink}>Fase 5 · Preparación comercial</text>
<text data-claude-text-id='f5-esfuerzo' x={L + W - 16} y={b5 + 22} textAnchor='end' fontSize='11.5' fill={quiet}>5–7 semanas-persona + piloto de 8 a 12 semanas</text>
<text data-claude-text-id='t51-id' x={cA} y={b5 + 54} fontWeight='600' fill={quiet}>T5.1</text><text data-claude-text-id='t51' x={nA} y={b5 + 54} fill={ink}>SLA, mesa de ayuda e incidentes</text>
<text data-claude-text-id='t52-id' x={cA} y={b5 + 72} fontWeight='600' fill={quiet}>T5.2</text><text data-claude-text-id='t52' x={nA} y={b5 + 72} fill={ink}>Licencia, términos y manuales</text>
<text data-claude-text-id='t53-id' x={cB} y={b5 + 54} fontWeight='600' fill={quiet}>T5.3</text><text data-claude-text-id='t53' x={nB} y={b5 + 54} fill={ink}>Piloto con clientes de referencia</text>
<text data-claude-text-id='t54-id' x={cB} y={b5 + 72} fontWeight='600' fill={quiet}>T5.4</text><text data-claude-text-id='t54' x={nB} y={b5 + 72} fill={ink}>Decidir si ser proveedor de FE</text>
</g>
<g data-claude-anchor='puerta-5'>{gate(g5)}<text data-claude-text-id='p5-nombre' x={gx} y={g5 - 4} fontSize='13' fontWeight='600' fill={ink}>Puerta 5</text>{chip(160, g5 - 17, 216, good, true)}<text data-claude-text-id='p5-estado' x='268' y={g5 - 4} textAnchor='middle' fontSize='11.5' fontWeight='600' fill={ink}>LISTO PARA COMERCIALIZACIÓN</text><text data-claude-text-id='p5-criterio' x={gx} y={g5 + 18} fontSize='11.5' fill={quiet}>SLA publicado y piloto de tres o más empresas durante dos meses sin incidentes graves</text></g>
</svg>;
};
