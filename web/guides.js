/* SophIA — Science-based Spanish baby sleep guides & age tips */
(function (global) {
  'use strict';

  const AGE_GUIDES = [
    {
      id: 'age-0-3',
      minM: 0, maxM: 3,
      badge: '0–3 meses',
      title: 'Recién nacido y cuarto trimestre',
      summary: 'Ventanas cortas de 45–90 min · 4 a 5 siestas flexibles',
      points: [
        'El ritmo circadiano todavía está madurando: no busques un reloj rígido, sigue las señales tempranas de sueño.',
        'La luz natural por la mañana y un ambiente tranquilo y oscuro por la noche ayudan a diferenciar el día de la noche.',
        'El sonido de útero o ruido rosa suave imita el entorno que conocía y facilita las transiciones.'
      ]
    },
    {
      id: 'age-4-6',
      minM: 3, maxM: 6.5,
      badge: '4–6 meses',
      title: 'Ritmo más predecible y cambio de los 4 meses',
      summary: 'Ventanas de 1 h 30 – 2 h 30 · 3 a 4 siestas',
      points: [
        'Hacia los 4 meses sus ciclos de sueño maduran y se parecen más a los de un adulto (pueden despertarse más entre ciclos).',
        'La primera ventana de la mañana suele ser la más corta y la de antes de dormir, la más larga.',
        'Si una siesta dura solo 30 minutos, acorta un poco la siguiente ventana de vigilia para evitar sobrecansancio.'
      ]
    },
    {
      id: 'age-7-9',
      minM: 6.5, maxM: 9.5,
      badge: '7–9 meses',
      title: 'Transición hacia 2 o 3 siestas',
      summary: 'Ventanas de 2 h 15 – 3 h 15 · 2 a 3 siestas',
      points: [
        'Cuando la tercera siesta empieza a retrasar mucho la hora de dormir, es señal de acercarse a 2 siestas.',
        'Muchos bebés practican gateo o sentarse en la cuna: dales mucho rato de movimiento en el suelo durante el día.',
        'Una rutina de noche corta y repetible (15–20 min) le da seguridad antes de dormir.'
      ]
    },
    {
      id: 'age-10-15',
      minM: 9.5, maxM: 15.5,
      badge: '10–15 meses',
      title: 'Dos siestas estables',
      summary: 'Ventanas de 3 h – 4 h · 2 siestas',
      points: [
        'La siesta de la mañana suele consolidarse y la de la tarde recarga energía hasta la noche.',
        'La ansiedad por separación puede intensificarse: acompañar con calma y constancia ayuda a que vuelva a dormirse.',
        'Mantener una hora de despertar parecida cada mañana estabiliza el resto del horario.'
      ]
    },
    {
      id: 'age-16-plus',
      minM: 15.5, maxM: 99,
      badge: '16+ meses',
      title: 'Hacia una gran siesta al mediodía',
      summary: 'Ventanas de 4 h 30 – 5 h 45 · 1 siesta larga',
      points: [
        'El paso de 2 a 1 siesta puede llevar varias semanas: algunos días necesitará adelantar un poco la hora de dormir.',
        'Evita que la siesta termine demasiado tarde para que llegue con suficiente presión de sueño a la noche.',
        'Un cuento tranquilo y música suave o ruido blanco marcan claramente el cierre del día.'
      ]
    }
  ];

  const TOPIC_GUIDES = [
    {
      id: 'cues',
      category: 'Señales',
      title: 'Cómo leer las señales de sueño a tiempo',
      summary: 'Actuar en las señales tempranas evita el llanto por sobrecansancio.',
      points: [
        'Señales tempranas (momento ideal): mirada perdida, bajar el ritmo, cejas ligeramente rosadas, buscar contacto.',
        'Señales tardías (ya pasado de vueltas): frotarse fuerte los ojos, arquear la espalda, llanto difícil de calmar.',
        'Usa la predicción de SophÍA como brújula y confía siempre en lo que ves en tu bebé.'
      ]
    },
    {
      id: 'short-naps',
      category: 'Siestas',
      title: 'Siestas cortas de 30 minutos',
      summary: 'Son completamente normales en los primeros meses.',
      points: [
        'Un ciclo de sueño infantil dura unos 30–45 minutos: despertarse ahí es biología, no un error.',
        'Oscuridad completa y ruido rosa constante ayudan a enlazar el siguiente ciclo sin sobresaltos.',
        'Si se despierta pronto, SophÍA acorta ligeramente la siguiente ventana para que no se acumule fatiga.'
      ]
    },
    {
      id: 'transitions',
      category: 'Horarios',
      title: 'Transiciones de siestas sin estrés',
      summary: 'Cuándo pasar de 4→3, 3→2 o 2→1 siestas.',
      points: [
        'Señales de cambio: le cuesta dormirse durante más de 20 min, rechaza la última siesta o se despierta muy temprano varios días seguidos.',
        'En Perfil puedes fijar el número de siestas a mano si estás justo en mitad de una transición.',
        'Durante el ajuste, adelantar la hora de dormir 20–30 min compensa el cansancio extra.'
      ]
    },
    {
      id: 'routine',
      category: 'Noche',
      title: 'Rutina de noche sencilla (15–20 min)',
      summary: 'Predecible, tranquila y siempre en el mismo orden.',
      points: [
        'Ejemplo práctico: baño o pañal limpio → pijama/saco → toma tranquila → canción + ruido suave → cuna.',
        'Bajar la intensidad de las luces 30 minutos antes estimula la melatonina natural.',
        'En SophÍA puedes activar el Modo noche (luna arriba) para no deslumbrar en la habitación a oscuras.'
      ]
    },
    {
      id: 'safe-sound',
      category: 'Sonidos',
      title: 'Uso seguro del ruido blanco',
      summary: 'Volumen suave y distancia adecuada.',
      points: [
        'Coloca el móvil a al menos 1–2 metros de la cuna, nunca pegado a la cabeza del bebé.',
        'El volumen ideal es parecido al sonido de una ducha suave de fondo (unos 50 dB, nunca estridente).',
        'El ruido rosa, marrón o de útero tiene menos agudos y suele resultar más cálido para dormir.'
      ]
    },
    {
      id: 'regressions',
      category: 'Cambios',
      title: 'Regresiones y picos de desarrollo',
      summary: 'Cuando el sueño se desordena unos días y luego vuelve.',
      points: [
        'Suelen coincidir con grandes hitos (darse la vuelta, gatear, ponerse de pie, nuevas palabras) o dentición.',
        'Prioriza el descanso como sea más fácil esos días; los hábitos se retoman sin problema cuando pasa el pico.',
        'El resumen semanal te ayuda a ver la tendencia general sin agobiarte por una sola noche difícil.'
      ]
    }
  ];

  function getAgeGuide(ageMonths) {
    const m = (ageMonths === null || ageMonths === undefined) ? 5 : ageMonths;
    return AGE_GUIDES.find(g => m >= g.minM && m < g.maxM) || AGE_GUIDES[AGE_GUIDES.length - 1];
  }

  global.SophiaGuides = {
    AGE_GUIDES,
    TOPIC_GUIDES,
    getAgeGuide
  };
})(window);
