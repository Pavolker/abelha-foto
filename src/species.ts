export interface BeeSpecies {
  readonly id: string;
  readonly commonName: string;
  readonly scientificName: string;
  readonly author: string;
  readonly aliases: readonly string[];
  readonly nestingHabit: string;
  readonly nest: string;
  readonly colony: string;
  readonly generalAspects: string;
  readonly flightDistance: string;
  readonly approxSizeMm: string;
  readonly sheetImage: string;
  readonly sourceUrl: string;
}

const SOURCE_URL = 'https://abelha.org.br/fichas-catalograficas-das-especies-relevantes-para-a-meliponicultura-2/';

export const BEE_SPECIES: readonly BeeSpecies[] = [
  {
    id: 'tetragona-clavipes',
    commonName: 'Borá',
    scientificName: 'Tetragona clavipes',
    author: '(Fabricius)',
    aliases: ['borá'],
    nestingHabit: 'Ocos em árvores',
    nest: 'Favos de cria horizontais em espiral, com células reais em sua periferia, e envoltos por invólucro. Os potes de alimento são ovoides, com 3 a 5 cm de altura. O batume é constituído por resina. A arquitetura da entrada do ninho é variável, desde uma fenda relativamente alongada, ou um tubo de resina endurecida com larga abertura, que permite a entrada de muitas abelhas.',
    colony: 'Uma rainha-mãe e 7.300 operárias em média (de 5.400 a 29.000 operárias)',
    generalAspects: 'Com comportamento territorialista, as operárias são muito defensivas: mordiscam e depositam resina em quem se aproxima de seu ninho ou o perturba. Comumente, invadem ninhos de outras espécies de abelhas sem ferrão quando muito próximos aos seus.',
    flightDistance: 'Desconhecida',
    approxSizeMm: '6,5 mm',
    sheetImage: './species/tetragona-clavipes.jpg',
    sourceUrl: SOURCE_URL,
  },
  {
    id: 'tetragonisca-angustula',
    commonName: 'Jataí',
    scientificName: 'Tetragonisca angustula',
    author: '(Latreille)',
    aliases: ['jataí', 'jaty'],
    nestingHabit: 'Ocos em árvores e cavidades em rochas, paredes, caixas de luz e de cartas',
    nest: 'Favos de cria horizontais sobrepostos, com presença de células reais, envoltos por invólucro. Os potes de alimento são ovais e há depósitos de resina viscosa e de cera branca pura. Construído com cerume, o tubo de entrada possui tamanho variável, podendo ser inclinado ou no formato de gancho com o orifício de entrada voltado para cima.',
    colony: 'Uma rainha-mãe e 5.000 operárias em média (de 2.000 a 8.000 operárias)',
    generalAspects: 'Operárias vivem cerca de 24 dias (máximo: 76 dias). As guardas são maiores que as demais operárias. Durante o dia, elas permanecem posicionadas sobre tubo de entrada ou voando pairadas próximas a ele. As rainhas virgens podem ser aprisionadas em câmaras reais. De dois a sete dias após a cópula, a rainha inicia a postura de ovos.',
    flightDistance: '0,6 km',
    approxSizeMm: '4 mm',
    sheetImage: './species/tetragonisca-angustula.jpg',
    sourceUrl: SOURCE_URL,
  },
  {
    id: 'leurotrigona-muelleri',
    commonName: 'Lambe-Olhos',
    scientificName: 'Leurotrigona muelleri',
    author: '(Friese)',
    aliases: ['lambe-olhos', 'mirim'],
    nestingHabit: 'Ocos em árvores e cavidades em paredes, alicerces de pedra, moirões de cerca e canos de ferro',
    nest: 'Células de cria são relativamente esféricas, ligadas umas às outras por conexões de cerume, formando cachos. Ausência de invólucro envolvendo as células de cria. Os potes de alimento são ovalados e com coloração amarela clara. Construído com cerume escuro e circundado por gotículas de resina, o curto tubo de entrada permite a entrada de mais de uma abelha.',
    colony: 'Uma rainha-mãe e 750 operárias em média (de 500 a 1.000 operárias)',
    generalAspects: 'Quando há necessidade de criar novas rainhas, operárias constroem células auxiliares com alimento larval ao lado de células com larvas. Pequenas pelotas de lixo são jogadas, e se acumulam, na frente da entrada do ninho. As operárias são tímidas e, quando molestadas, entram em seus ninhos. Estes ocupam cavidades de 0,2 a 0,5 L de volume.',
    flightDistance: 'Desconhecida',
    approxSizeMm: '3 mm',
    sheetImage: './species/leurotrigona-muelleri.jpg',
    sourceUrl: SOURCE_URL,
  },
  {
    id: 'melipona-quadrifasciata',
    commonName: 'Mandaçaia MQA',
    scientificName: 'Melipona quadrifasciata anthidioides',
    author: 'Lepeletier',
    aliases: ['mandaçaia', 'mandaçaia MQA'],
    nestingHabit: 'Ocos em árvores',
    nest: 'Favos de cria horizontais sobrepostos, compostos por células de cria de igual tamanho, envoltos por invólucro. Presença de batume (mistura de barro e resina) delimitando o ninho na cavidade. A entrada do ninho é formada por um orifício situado no centro de raios convergentes (como cristas salientes alternadas por sulcos) de barro.',
    colony: 'Uma rainha-mãe e 900 operárias em média (de 300 a 1.500 operárias)',
    generalAspects: 'Duas subespécies: M. quadrifasciata quadrifasciata e M. quadrifasciata anthidioides. As forrageiras iniciam suas atividades de voo em temperaturas baixas, de 13 a 14 °C. Elas não usam trilhas de cheiro para recrutar abelhas do seu ninho para as fontes de alimento. Cerca de seis dias após a cópula, a rainha inicia a postura de ovos.',
    flightDistance: '2 km',
    approxSizeMm: '10 mm',
    sheetImage: './species/melipona-quadrifasciata.jpg',
    sourceUrl: SOURCE_URL,
  },
  {
    id: 'scaptotrigona-postica',
    commonName: 'Mandaguari Preta',
    scientificName: 'Scaptotrigona postica',
    author: '(Latreille)',
    aliases: ['mandaguari', 'canudo', 'mandaguari preta'],
    nestingHabit: 'Ocos em árvores',
    nest: 'Favos de cria horizontais sobrepostos, com presença de células reais, envoltos por invólucro. Construído com cerume, o tubo de entrada tem coloração bege, levemente mais escuro que o tubo de S. xanthotricha.',
    colony: 'Uma rainha-mãe e 8.000 operárias em média (de 6.000 a 10.000 operárias)',
    generalAspects: 'Operárias vivem cerca de 33-39 dias (máximo: 60 dias). No recrutamento de companheiras de ninho, as forrageiras fornecem informações específicas sobre direção e distância do local da fonte de alimento. Algumas colônias podem compartilhar uma cavidade, dividida por placas de batume. Cerca de duas semanas após a enxameagem, a rainha inicia a postura de ovos.',
    flightDistance: '0,9 km',
    approxSizeMm: '6 mm',
    sheetImage: './species/scaptotrigona-postica.jpg',
    sourceUrl: SOURCE_URL,
  },
  {
    id: 'plebeia-droryana',
    commonName: 'Mirim Droryana',
    scientificName: 'Plebeia droryana',
    author: '(Friese)',
    aliases: ['mirim-droriana', 'mirim droryana'],
    nestingHabit: 'Ocos em árvores',
    nest: 'Favos de cria horizontais sobrepostos ou helicoidais, com presença de células reais, envoltos por invólucro. Conectando a região dos potes de alimento à entrada do ninho, há o tubo de ingresso com alguns centímetros, e uma abóbada pronunciada. Pode haver dois orifícios de entrada, construída com cerume e resina, que diferem em tamanho, estando o menor acima alguns centímetros do maior.',
    colony: 'Uma rainha-mãe e 2.400 operárias em média (de 1.070 a 3.000 operárias)',
    generalAspects: 'Operárias vivem cerca de 42 dias (máximo: 75 dias). Na entrada dos ninhos, as operárias utilizam pequenas gotas de resina para defesa contra inimigos. Durante as épocas frias nas regiões subtropicais, as operárias param de construir células de cria e, consequentemente, as rainhas interrompem a postura de ovos (diapausa reprodutiva). As rainhas virgens podem ser aprisionadas em câmaras reais.',
    flightDistance: '0,5 km',
    approxSizeMm: '3,5 mm',
    sheetImage: './species/plebeia-droryana.jpg',
    sourceUrl: SOURCE_URL,
  },
  {
    id: 'scaptotrigona-bipunctata',
    commonName: 'Tubuna',
    scientificName: 'Scaptotrigona bipunctata',
    author: '(Lepeletier)',
    aliases: ['tubuna', 'canudo'],
    nestingHabit: 'Ocos em árvores',
    nest: 'Favos de cria horizontais sobrepostos, com presença de células reais, envoltos por invólucro. Construído com cerume, o tubo de entrada tem formato de funil ou de trombeta.',
    colony: 'Sem informações disponíveis',
    generalAspects: 'Associação com fungo filamentoso, que cresce na superfície do alimento larval das células de cria e é ingerido pelas larvas. Trilhas de cheiro são utilizadas pelas forrageiras para recrutar abelhas de seus ninhos para fontes de alimento.',
    flightDistance: 'Desconhecida',
    approxSizeMm: '5,5 mm',
    sheetImage: './species/scaptotrigona-bipunctata.jpg',
    sourceUrl: SOURCE_URL,
  },
  {
    id: 'melipona-flavolineata',
    commonName: 'Uruçu Amarela',
    scientificName: 'Melipona flavolineata',
    author: 'Friese',
    aliases: ['uruçu-amarela', 'ira-açu', 'uruçu amarela'],
    nestingHabit: 'Ocos em árvores',
    nest: 'Favos de cria horizontais sobrepostos, compostos por células de cria de igual tamanho, envoltos por invólucro. Presença de batume (mistura de barro e resina) delimitando o ninho na cavidade. A entrada do ninho é formada por um orifício situado no centro de raios convergentes (como cristas salientes alternadas por sulcos) de barro.',
    colony: 'Uma rainha-mãe e 1.500 operárias em média (de 770 a 3.000 operárias)',
    generalAspects: 'Como comportamento de defesa contra inimigos, as operárias bloqueiam a entrada de seus ninhos com pequenas bolas de batume ou resina endurecida.',
    flightDistance: 'Desconhecida',
    approxSizeMm: '9 mm',
    sheetImage: './species/melipona-flavolineata.jpg',
    sourceUrl: SOURCE_URL,
  },
];

const speciesById = new Map(BEE_SPECIES.map(species => [species.id, species]));

export function findSpecies(id: string | null | undefined): BeeSpecies | undefined {
  return id ? speciesById.get(id) : undefined;
}
