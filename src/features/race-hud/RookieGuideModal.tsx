import {
  AlertTriangle,
  Timer,
  BatteryCharging,
  Cpu,
  Eye,
  Flame,
  FlaskConical,
  Headphones,
  Route,
  Target,
  Trophy,
  Wind,
  Wrench,
  X,
} from 'lucide-react';

interface RookieGuideModalProps {
  showCoach: boolean;
  onToggleCoach: () => void;
  showObjectives: boolean;
  onToggleObjectives: () => void;
  onOpenEngineering: () => void;
  onClose: () => void;
}

export function RookieGuideModal({
  showCoach,
  onToggleCoach,
  showObjectives,
  onToggleObjectives,
  onOpenEngineering,
  onClose,
}: RookieGuideModalProps) {
  return (
    <div className="modal-backdrop">
      <div className="guide-modal" role="dialog" aria-label="Guía Visual para Novatos F1">
        <div className="modal-head">
          <div>
            <span className="kicker-tag">ACADEMIA DEL MURO DE BOXES · GUÍA PARA NOVATOS</span>
            <h2>Cómo dominar APEX 26 y ganar carreras</h2>
          </div>
          <button type="button" className="btn-icon-close" onClick={onClose} aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>

        <div className="guide-body">
          {/* Section 1: Answering the exact user mystery: Why did I drop from P3 to P14?! */}
          <section className="guide-section guide-mystery">
            <h3>
              <AlertTriangle size={16} /> ¿Por qué iba en 3.º y bajé de golpe hasta el 14.º?
            </h3>
            <p className="guide-intro">
              En Fórmula 1 casi nunca pierdes 10 lugares "porque sí". Casi siempre ocurre por una de
              estas 4 razones (y el <b>Ingeniero de Pista</b> te avisará en vivo cuando pase):
            </p>
            <div className="guide-causes-grid">
              <div className="guide-cause-card cause-blue">
                <strong>1. Parada en Boxes (~21s perdidos)</strong>
                <p>
                  Cuando paras a cambiar llantas, el pelotón sigue avanzando y bajas ~8–11 puestos
                  de golpe. <b>¡Es temporal!</b> Cuando los rivales de adelante entren a boxes, tú
                  recuperarás esos lugares con goma más rápida.
                </p>
              </div>
              <div className="guide-cause-card cause-red">
                <strong>2. El "Precipicio" de las Llantas (Cliff)</strong>
                <p>
                  Si la vida de tus gomas cae por debajo de <b>34% (Blando)</b> o <b>25% (Medio)</b>,
                  pierden agarre de golpe y cedes <b>+2 a +4 segundos por vuelta</b>. ¡Cambia antes
                  de llegar al límite!
                </p>
              </div>
              <div className="guide-cause-card cause-amber">
                <strong>3. Sobrecalentamiento (Ataque excesivo)</strong>
                <p>
                  Dejar el ritmo en <b>Ataque</b> todo el tiempo sube la goma arriba de <b>110°C</b>:
                  se degrada el doble de rápido y pierdes agarre. Úsalo solo 2–3 vueltas para rebasar
                  y luego regresa a <b>Neutro</b> o <b>Conservar</b>.
                </p>
              </div>
              <div className="guide-cause-card cause-purple">
                <strong>4. Lluvia con Slicks o Alerón Dañado</strong>
                <p>
                  Si la humedad sube de <b>20% H₂O</b> y sigues con Blando/Medio/Duro, pierdes hasta
                  8s por vuelta (pon <b>Intermedios</b>). Y si chocaste (aviso <b>⚠%</b>), entra a
                  boxes para reparar el alerón.
                </p>
              </div>
            </div>
          </section>

          <section className="guide-section">
            <h3>
              <Timer size={16} /> Clasificación: gánate el lugar de salida
            </h3>
            <p className="guide-intro">
              Antes de la carrera, pulsa <b>Clasificación</b>. Elige gomas y riesgo, y manda a cada
              auto a pista cuando te convenga: sale, calienta gomas y hace su vuelta rápida. En cada
              tanda quedan fuera los más lentos.
            </p>
            <p className="guide-intro">
              <b>Salir tarde</b> da más agarre, pero hay tráfico y una bandera roja puede dejarte sin
              vuelta. <b>Al límite</b> es más rápido y falla más. Las gomas que uses llegan gastadas a
              la carrera, así que piensa qué juegos quieres guardar.
            </p>
          </section>

          {/* Section 2: Plain-Spanish visual cheat sheet of EVERY tool */}
          <section className="guide-section">
            <h3>Guía visual de cada herramienta del Muro de Boxes</h3>
            <div className="guide-tools-grid">
              <div className="guide-tool-card">
                <div className="gtc-head">
                  <Flame size={15} className="ic-red" />
                  <strong>Ritmo (Conservar / Neutro / Empujar / Ataque)</strong>
                </div>
                <p>
                  Controla cuánto exige el piloto a las llantas. <b>Neutro</b> es tu base segura. Usa{' '}
                  <b>Empujar/Ataque</b> antes o después de boxes para rebasar, y <b>Conservar</b> si
                  la temperatura se pone en rojo o quieres alargar tu parada.
                </p>
              </div>

              <div className="guide-tool-card">
                <div className="gtc-head">
                  <BatteryCharging size={15} className="ic-green" />
                  <strong>ERS y Override 350kW (Batería eléctrica)</strong>
                </div>
                <p>
                  Deja en <b>Balance</b> normalmente. Si baja de 25%, pon <b>Recarga</b>. Cuando
                  estés a menos de <b>1.0s</b> del rival de adelante, pulsa{' '}
                  <b>Armar Override 350kW</b> para lanzar el impulso eléctrico y adelantarlo en la
                  recta.
                </p>
              </div>

              <div className="guide-tool-card">
                <div className="gtc-head">
                  <Wind size={15} className="ic-cyan" />
                  <strong>Aero Activa 2026 (Modo Z / Modo X)</strong>
                </div>
                <p>
                  <b>Déjalo siempre en AUTO Z/X</b>. En automático abre alas en rectas (Modo X, más
                  velocidad) y las cierra en curvas (Modo Z, más agarre). Forzar Modo X en curvas te
                  hace perder tiempo y quema las llantas.
                </p>
              </div>

              <div className="guide-tool-card">
                <div className="gtc-head">
                  <Wrench size={15} className="ic-amber" />
                  <strong>Parada en Boxes + Proyección de Salida</strong>
                </div>
                <p>
                  El indicador <b>Boxes → P#</b> te avisa exactamente en qué lugar saldrías si paras
                  ahora (y en verde si sales en aire limpio). <b>Tip pro:</b> si sale{' '}
                  <b>Safety Car / VSC</b>, parar cuesta casi la mitad de tiempo.
                </p>
              </div>

              <div className="guide-tool-card">
                <div className="gtc-head">
                  <Cpu size={15} className="ic-purple" />
                  <strong>Estrategia Monte Carlo</strong>
                </div>
                <p>
                  Simula cientos de carreras posibles en 1 segundo y te dice la{' '}
                  <b>vuelta exacta ideal para parar</b> y qué compuesto montar. Si dudas, pulsa{' '}
                  <b>Aplicar recomendación</b> y listo.
                </p>
              </div>

              <div className="guide-tool-card">
                <div className="gtc-head">
                  <Eye size={15} className="ic-amber" />
                  <strong>Muros rivales + Análisis de la carrera</strong>
                </div>
                <p>
                  Cada equipo juega distinto: unos responden a tu parada, otros esperan y otros{' '}
                  <b>cantan paradas falsas por radio</b>. Míralo en <b>Estrategia</b>. Al terminar,{' '}
                  <b>Analizar carrera</b> te dice qué decisión cambiaba el resultado y te deja
                  repetirla.
                </p>
              </div>

              <div className="guide-tool-card">
                <div className="gtc-head">
                  <Route size={15} className="ic-green" />
                  <strong>Línea de Carrera + Ingeniería I+D</strong>
                </div>
                <p>
                  El botón <b>Línea</b> muestra la trazada óptima (Verde gas · Amarillo vértice ·
                  Rojo frenada). Entre carreras, entra a <b>Ingeniería</b> para gastar tu presupuesto
                  y horas de Túnel de Viento en mejoras reales para tu auto.
                </p>
              </div>
            </div>
          </section>

          {/* Section 3: 4-step golden rule to win */}
          <section className="guide-section guide-checklist">
            <h3>
              <Trophy size={16} /> Regla de Oro en 4 pasos para subir al podio
            </h3>
            <ol>
              <li>
                <b>Antes de correr:</b> abre <b>Ingeniería</b>, ajusta el <b>Ala</b> según la pista
                (Baja en Monza/México, Alta en Mónaco) e instala una mejora si tienes presupuesto.
              </li>
              <li>
                <b>Vuelta 1 a 10:</b> deja <b>Aero en AUTO</b>, <b>Ritmo en Neutro</b> y vigila a{' '}
                <b>tus 2 pilotos</b> (abajo a la izquierda).
              </li>
              <li>
                <b>Ventana de Boxes:</b> entra antes de que la goma baje del 35%, o aprovecha de
                inmediato cualquier <b>Safety Car / lluvia</b>. Usa al menos 2 compuestos
                secos distintos en carrera seca: si no, recibes 30 s de sanción (Novato) o la
                descalificación (los demás niveles).
              </li>
              <li>
                <b>Ataque final:</b> cuando tengas batería &gt;50% y un rival a &lt;1.0s, activa{' '}
                <b>Override 350kW</b> + <b>Empujar</b> para pasarlo en la recta.
              </li>
            </ol>
          </section>
        </div>

        <div className="guide-footer">
          <label className="guide-coach-toggle">
            <input type="checkbox" checked={showObjectives} onChange={onToggleObjectives} />
            <Target size={14} />
            <span>Darme mini objetivos durante la carrera (cumplirlos da presupuesto)</span>
          </label>
          <label className="guide-coach-toggle">
            <input type="checkbox" checked={showCoach} onChange={onToggleCoach} />
            <Headphones size={14} />
            <span>Mostrar consejos en vivo del Ingeniero de Pista durante la carrera</span>
          </label>
          <div className="guide-footer-btns">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                onClose();
                onOpenEngineering();
              }}
            >
              <FlaskConical size={14} /> Ir a Ingeniería I+D
            </button>
            <button type="button" className="btn-launch-race" onClick={onClose}>
              ¡Entendido, a correr!
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
