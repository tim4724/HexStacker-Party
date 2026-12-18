'use strict';

// i18n: lightweight internationalization for HexStacker Party
// Locale data is embedded to avoid async loading and flash of untranslated content.

var LOCALES = {
  en: {
    // Web display
    hud_hold: 'Hold',
    hud_next: 'Next',
    hud_empty: 'Empty',
    hud_level: 'Lv {level}',
    hud_lock: 'On lock',
    hud_rows: { one: '+{count} row', other: '+{count} rows' },
    lobby_scan: 'Scan to join',
    lobby_count: { one: '{count} player', other: '{count} players' },
    round_winner: '{name} wins!',
    local_scores: 'Local highscores',
    welcome_players: '1–8 players',
    welcome_phone: 'Play with your phone',
    lobby_start: 'Start game',
    // Canvas UI labels
    hold: 'HOLD',
    next: 'NEXT',
    level: 'LEVEL',
    lines: 'LINES',
    ko: 'KO',
    go: 'GO',
    scan_to_rejoin: 'SCAN',
    triple: 'TRIPLE!',
    double: 'DOUBLE',

    // Lobby
    scan_hint: 'Scan code with your phone',
    waiting_for_players: 'Waiting for players',
    start_n_players: { one: 'START ({count} player)', other: 'START ({count} players)' },
    start: 'START',

    // Buttons
    start_new_game: 'START NEW GAME',
    watch_trailer: 'Watch trailer',
    trailer_dialog_title: 'Game trailer',
    // Store badge link labels: each locale repeats the text on its badge image
    badge_apple_tv: 'Download on Apple TV', badge_google_play: 'Get it on Google Play',
    close: 'Close',
    play_again: 'Play Again',
    new_game: 'New Game',
    leave_game: 'Leave Game', rename: 'Change name', back: 'Back',
    continue_btn: 'Continue',
    reconnect: 'RECONNECT',
    join: 'JOIN',
    share_aria: 'Share hexstacker.com',

    // Connection
    reconnecting: 'RECONNECTING',
    disconnected: 'DISCONNECTED',
    connecting: 'CONNECTING',
    loading: 'Loading...',
    attempt_n_of_m: 'Attempt {attempt} of {max}',
    display_reconnecting: 'Display reconnecting...',
    bad_connection: 'Bad Connection',
    report_bad_latency: 'Report bad latency',
    relay_server_status_label: 'Relay server status',

    // Screens
    paused: 'PAUSED',
    room_not_found: 'Room Not Found',
    game_ended: 'Game ended',
    game_full: 'Room is Full',
    chip_players: '1–8', chip_players_sub: 'Players',
    chip_browser: 'Browser', chip_browser_sub: 'or TV app',
    chip_controller: 'Phone', chip_controller_sub: 'As controller',
    chip_rounds: '3 min', chip_rounds_sub: 'Per match',
    banner_open_large: 'Open on a large screen',
    device_choice_continue: 'Continue on this device',
    // App offer (controller name screen)
    app_offer_title: 'Plays best in the app',
    app_offer_size: 'Under 5 MB',
    app_offer_get: 'Get the app',
    app_offer_browser: 'Play in the browser',
    game_in_progress: 'Game in progress. Please wait for New Game.',
    waiting_for_host_to_start: 'Waiting for {name} to start the game',
    waiting_for_host_to_continue: 'Waiting for {name} to continue',

    // Results
    n_lines: { one: '{count} line', other: '{count} lines' },
    level_n: 'Level {level}',
    new_player: 'New player',
    leaderboard_heading: 'Highscores', leaderboard_record: 'Highscore',
    leaderboard_alltime: 'All-time', leaderboard_monthly: 'Monthly',
    leaderboard_round: 'This match', leaderboard_new_best: 'New best',
    leaderboard_yours: 'Your highscores',

    // Misc
    player: 'Player',
    level_heading: 'Level',
    color_choose: 'Choose color {n}',
    color_choose_heading: 'Choose your color',
    color_close: 'Close',
    enter_name: 'Enter name...',
    copied: 'Copied',
    touchpad: 'Touchpad',
    privacy: 'Privacy',
    imprint: 'Imprint',

    // TV Open Source Licenses page (Apple TV / Android TV; no web counterpart).
    licenses_title: 'Licenses',

    // Credits
    stacked_by: 'Stacked by Tim',
    music_by: 'Music by FoxSynergy (CC-BY 3.0)',

    // Hex
    hex_lines_level: 'Lines {lines}  Level {level}',

    // Gesture hints
    swipe: 'Swipe',
    tap: 'Tap',
    flick: 'Flick',
    gesture_move: 'move',
    gesture_rotate: 'rotate',
    gesture_drop: 'drop',
    gesture_hold: 'hold',

    // Settings overlay
    settings_title: 'SETTINGS',
    settings_done: 'DONE',
    settings_game_music: 'Game Music',
    settings_touch_sounds: 'Touch Sounds',
    settings_haptics: 'Haptics',
    settings_haptics_hint: 'Vibration may not work on all devices',
    settings_haptic_off: 'Off',
    settings_haptic_light: 'Light',
    settings_haptic_medium: 'Med',
    settings_haptic_strong: 'Strong',
    settings_sensitivity: 'Sensitivity',

    // Display toolbar
    fullscreen: 'Fullscreen',

    // Action buttons without visible text
    pause: 'Pause',
    copy_url: 'Copy URL',
    level_minus: 'Decrease level',
    level_plus: 'Increase level',

    // Web Share API
    share_text: 'Multiplayer hex stacker. Play with friends, no install.',
  },

  de: {
    // Web display
    hud_hold: 'Halten',
    hud_next: 'Danach',
    hud_empty: 'Leer',
    hud_level: 'Lv {level}',
    hud_lock: 'Beim Ablegen',
    hud_rows: { one: '+{count} Reihe', other: '+{count} Reihen' },
    lobby_scan: 'Zum Beitreten scannen',
    lobby_count: '{count} Spieler',
    round_winner: '{name} gewinnt!',
    local_scores: 'Lokale Bestleistungen',
    welcome_players: '1–8 Spieler',
    welcome_phone: 'Spiele mit deinem Handy',
    lobby_start: 'Spiel starten',
    hold: 'HOLD', next: 'NEXT', level: 'LEVEL', lines: 'ZEILEN',
    ko: 'K.O.', go: 'LOS', scan_to_rejoin: 'SCANNEN',
    triple: 'TRIPLE!', double: 'DOUBLE',
    scan_hint: 'Code mit dem Handy scannen',
    waiting_for_players: 'Warte auf Spieler',
    start_n_players: { one: 'START ({count} Spieler)', other: 'START ({count} Spieler)' },
    start: 'START', start_new_game: 'NEUES SPIEL', watch_trailer: 'Trailer ansehen', trailer_dialog_title: 'Spieltrailer', close: 'Schließen',
    badge_apple_tv: 'Laden bei Apple TV', badge_google_play: 'Jetzt bei Google Play',
    play_again: 'Nochmal',
    new_game: 'Neues Spiel',
    leave_game: 'Spiel verlassen', rename: 'Namen ändern', back: 'Zurück',
    continue_btn: 'Weiter',
    reconnect: 'NEU VERBINDEN', join: 'BEITRETEN',
    share_aria: 'hexstacker.com teilen',
    reconnecting: 'VERBINDE NEU', disconnected: 'GETRENNT',
    connecting: 'VERBINDE',
    loading: 'Wird geladen...',
    attempt_n_of_m: 'Versuch {attempt} von {max}',
    display_reconnecting: 'Display verbindet sich neu...',
    bad_connection: 'Schlechte Verbindung',
    report_bad_latency: 'Schlechte Latenz melden',
    relay_server_status_label: 'Relay-Server-Status',
    paused: 'PAUSIERT', room_not_found: 'Raum nicht gefunden', game_full: 'Raum ist voll',
    game_ended: 'Spiel beendet',
    chip_players: '1–8', chip_players_sub: 'Spieler',
    chip_browser: 'Browser', chip_browser_sub: 'oder TV-App',
    chip_controller: 'Handy', chip_controller_sub: 'Als Controller',
    chip_rounds: '3 Min', chip_rounds_sub: 'Pro Runde',
    banner_open_large: 'Auf großem Bildschirm öffnen',
    device_choice_continue: 'Auf diesem Gerät fortfahren',
    app_offer_title: 'Am besten in der App',
    app_offer_size: 'Unter 5 MB',
    app_offer_get: 'App holen',
    app_offer_browser: 'Im Browser spielen',
    game_in_progress: 'Spiel läuft. Warte auf die nächste Runde.',
    waiting_for_host_to_start: 'Warte auf {name}...',
    waiting_for_host_to_continue: 'Warte auf {name}...',
    n_lines: { one: '{count} Zeile', other: '{count} Zeilen' },
    level_n: 'Level {level}', player: 'Spieler', level_heading: 'Level',
    new_player: 'Neuer Spieler',
    leaderboard_heading: 'Highscores', leaderboard_record: 'Highscore',
    leaderboard_alltime: 'Allzeit', leaderboard_monthly: 'Dieser Monat',
    leaderboard_round: 'Diese Runde', leaderboard_new_best: 'Neuer Rekord',
    leaderboard_yours: 'Deine Highscores',
    color_choose: 'Farbe {n} wählen',
    color_choose_heading: 'Farbe wählen', color_close: 'Schließen',
    enter_name: 'Name...', copied: 'Kopiert', touchpad: 'Touchpad', privacy: 'Datenschutz',
    imprint: 'Impressum',
    licenses_title: 'Lizenzen',
    stacked_by: 'Entwickelt von Tim', music_by: 'Musik von FoxSynergy (CC-BY 3.0)',
    hex_lines_level: 'Zeilen {lines}  Level {level}',
    swipe: 'Wischen', tap: 'Tippen', flick: 'Schnippen',
    gesture_move: 'Bewegen', gesture_rotate: 'Drehen',
    gesture_drop: 'Fallen', gesture_hold: 'Halten',
    settings_title: 'EINSTELLUNGEN', settings_done: 'FERTIG',
    settings_game_music: 'Musik', settings_touch_sounds: 'Touch-Sounds',
    settings_haptics: 'Vibration', settings_haptics_hint: 'Vibration funktioniert nicht mit jedem Gerät',
    settings_haptic_off: 'Aus', settings_haptic_light: 'Leicht',
    settings_haptic_medium: 'Mittel', settings_haptic_strong: 'Stark',
    settings_sensitivity: 'Empfindlichkeit',
    fullscreen: 'Vollbild', pause: 'Pause', copy_url: 'URL kopieren',
    level_minus: 'Level runter', level_plus: 'Level rauf',
    share_text: 'Hex-Stacker für mehrere Spieler. Spiel mit Freunden, ohne Installation.',
  },

  fr: {
    // Web display
    hud_hold: 'Réserve',
    hud_next: 'Suite',
    hud_empty: 'Vide',
    hud_level: 'Niv. {level}',
    hud_lock: 'À la pose',
    hud_rows: { one: '+{count} ligne', other: '+{count} lignes' },
    lobby_scan: 'Scanner pour jouer',
    lobby_count: { one: '{count} joueur', other: '{count} joueurs' },
    round_winner: '{name} gagne !',
    local_scores: 'Records locaux',
    welcome_players: '1–8 joueurs',
    welcome_phone: 'Jouez avec votre téléphone',
    lobby_start: 'Lancer la partie',
    hold: 'HOLD', next: 'SUIVANT', level: 'NIVEAU', lines: 'LIGNES',
    ko: 'K.O.', go: 'GO', scan_to_rejoin: 'SCANNER',
    triple: 'TRIPLE !', double: 'DOUBLE',
    scan_hint: 'Scanne le code avec ton téléphone',
    waiting_for_players: 'En attente de joueurs',
    start_n_players: { one: 'LANCER ({count} joueur)', other: 'LANCER ({count} joueurs)' },
    start: 'LANCER', start_new_game: 'NOUVELLE PARTIE', watch_trailer: 'Voir la bande-annonce', trailer_dialog_title: 'Bande-annonce du jeu', close: 'Fermer',
    badge_apple_tv: 'Télécharger sur Apple TV', badge_google_play: 'Disponible sur Google Play',
    play_again: 'Rejouer',
    new_game: 'Nouvelle partie',
    leave_game: 'Quitter la partie', rename: 'Changer de nom', back: 'Retour',
    continue_btn: 'Continuer',
    reconnect: 'SE RECONNECTER', join: 'REJOINDRE',
    share_aria: 'Partager hexstacker.com',
    reconnecting: 'RECONNEXION', disconnected: 'DÉCONNECTÉ',
    connecting: 'CONNEXION',
    loading: 'Chargement...',
    attempt_n_of_m: 'Tentative {attempt} sur {max}',
    display_reconnecting: 'Reconnexion de l\'écran...',
    bad_connection: 'Mauvaise connexion',
    report_bad_latency: 'Signaler une mauvaise latence',
    relay_server_status_label: 'État du serveur relais',
    paused: 'EN PAUSE', room_not_found: 'Salle introuvable', game_full: 'Salle pleine',
    game_ended: 'Partie terminée',
    chip_players: '1–8', chip_players_sub: 'Joueurs',
    chip_browser: 'Navigateur', chip_browser_sub: 'ou app TV',
    chip_controller: 'Téléphone', chip_controller_sub: 'Comme manette',
    chip_rounds: '3 min', chip_rounds_sub: 'Par partie',
    banner_open_large: 'Ouvre sur un grand écran',
    device_choice_continue: 'Continuer sur cet appareil',
    app_offer_title: 'Encore mieux dans l\'app',
    app_offer_size: 'Moins de 5 Mo',
    app_offer_get: 'Obtenir l\'app',
    app_offer_browser: 'Jouer dans le navigateur',
    game_in_progress: 'Partie en cours. Attends la prochaine.',
    waiting_for_host_to_start: 'En attente de {name}...',
    waiting_for_host_to_continue: 'En attente de {name}...',
    n_lines: { one: '{count} ligne', other: '{count} lignes' },
    level_n: 'Niveau {level}', player: 'Joueur', level_heading: 'Niveau',
    new_player: 'Nouveau joueur',
    leaderboard_heading: 'Meilleurs scores', leaderboard_record: 'Meilleur score',
    leaderboard_alltime: 'Général', leaderboard_monthly: 'Mensuel',
    leaderboard_round: 'Cette partie', leaderboard_new_best: 'Nouveau record',
    leaderboard_yours: 'Tes meilleurs scores',
    color_choose: 'Choisir la couleur {n}',
    color_choose_heading: 'Choisis ta couleur', color_close: 'Fermer',
    enter_name: 'Entre ton nom...', copied: 'Copié', touchpad: 'Pavé tactile',
    privacy: 'Confidentialité', imprint: 'Mentions légales',
    licenses_title: 'Licences',
    hex_lines_level: 'Lignes {lines}  Niveau {level}',
    swipe: 'Glisser', tap: 'Appuyer', flick: 'Lancer',
    gesture_move: 'déplacer', gesture_rotate: 'tourner',
    stacked_by: 'Créé par Tim', music_by: 'Musique par FoxSynergy (CC-BY 3.0)',
    gesture_drop: 'lâcher', gesture_hold: 'maintenir',
    settings_title: 'RÉGLAGES', settings_done: 'OK',
    settings_game_music: 'Musique', settings_touch_sounds: 'Sons tactiles',
    settings_haptics: 'Vibration', settings_haptics_hint: 'La vibration peut ne pas marcher partout',
    settings_haptic_off: 'Off', settings_haptic_light: 'Léger',
    settings_haptic_medium: 'Moyen', settings_haptic_strong: 'Fort',
    settings_sensitivity: 'Sensibilité',
    fullscreen: 'Plein écran', pause: 'Pause', copy_url: 'Copier l\'URL',
    level_minus: 'Baisser le niveau', level_plus: 'Monter le niveau',
    share_text: 'Hex-stacker multijoueur. Joue avec tes amis, sans installation.',
  },

  pt: {
    // Web display
    hud_hold: 'Guardar',
    hud_next: 'Próxima',
    hud_empty: 'Vazio',
    hud_level: 'Nv. {level}',
    hud_lock: 'Ao fixar',
    hud_rows: { one: '+{count} linha', other: '+{count} linhas' },
    lobby_scan: 'Escaneie para jogar',
    lobby_count: { one: '{count} jogador', other: '{count} jogadores' },
    round_winner: '{name} venceu!',
    local_scores: 'Recordes locais',
    welcome_players: '1–8 jogadores',
    welcome_phone: 'Jogue com o celular',
    lobby_start: 'Iniciar partida',
    hold: 'HOLD', next: 'NEXT', level: 'NÍVEL', lines: 'LINHAS',
    ko: 'K.O.', go: 'JÁ!', scan_to_rejoin: 'ESCANEIA',
    triple: 'TRIPLE!', double: 'DOUBLE',
    scan_hint: 'Escaneia o código com o celular',
    waiting_for_players: 'Aguardando jogadores',
    start_n_players: { one: 'INICIAR ({count} jogador)', other: 'INICIAR ({count} jogadores)' },
    start: 'INICIAR', start_new_game: 'NOVO JOGO', watch_trailer: 'Ver trailer', trailer_dialog_title: 'Trailer do jogo', close: 'Fechar',
    badge_apple_tv: 'Baixar na Apple TV', badge_google_play: 'Disponível no Google Play',
    play_again: 'Jogar novamente',
    new_game: 'Novo jogo',
    leave_game: 'Sair do jogo', rename: 'Mudar nome', back: 'Voltar',
    continue_btn: 'Continuar',
    reconnect: 'RECONECTAR', join: 'ENTRAR',
    share_aria: 'Partilhar hexstacker.com',
    reconnecting: 'RECONECTANDO', disconnected: 'DESCONECTADO',
    connecting: 'CONECTANDO',
    loading: 'Carregando...',
    attempt_n_of_m: 'Tentativa {attempt} de {max}',
    display_reconnecting: 'Tela reconectando...',
    bad_connection: 'Conexão ruim',
    report_bad_latency: 'Reportar latência ruim',
    relay_server_status_label: 'Status do servidor relay',
    paused: 'PAUSADO', room_not_found: 'Sala não encontrada', game_full: 'Sala cheia',
    game_ended: 'Jogo encerrado',
    chip_players: '1–8', chip_players_sub: 'Jogadores',
    chip_browser: 'Navegador', chip_browser_sub: 'ou app de TV',
    chip_controller: 'Telefone', chip_controller_sub: 'Como controlo',
    chip_rounds: '3 min', chip_rounds_sub: 'Por partida',
    banner_open_large: 'Abre numa tela maior',
    device_choice_continue: 'Continuar neste aparelho',
    app_offer_title: 'Melhor no app',
    app_offer_size: 'Menos de 5 MB',
    app_offer_get: 'Baixar o app',
    app_offer_browser: 'Jogar no navegador',
    game_in_progress: 'Jogo em andamento. Espera a próxima.',
    waiting_for_host_to_start: 'Esperando {name}...',
    waiting_for_host_to_continue: 'Esperando {name}...',
    n_lines: { one: '{count} linha', other: '{count} linhas' },
    level_n: 'Nível {level}', player: 'Jogador', level_heading: 'Nível',
    new_player: 'Novo jogador',
    leaderboard_heading: 'Recordes', leaderboard_record: 'Recorde',
    leaderboard_alltime: 'Geral', leaderboard_monthly: 'Mensal',
    leaderboard_round: 'Esta partida', leaderboard_new_best: 'Novo recorde',
    leaderboard_yours: 'Seus recordes',
    color_choose: 'Escolher cor {n}',
    color_choose_heading: 'Escolha sua cor', color_close: 'Fechar',
    enter_name: 'Digita o nome...', copied: 'Copiado', touchpad: 'Touchpad',
    privacy: 'Privacidade', imprint: 'Aviso legal',
    licenses_title: 'Licenças',
    stacked_by: 'Criado por Tim', music_by: 'Música de FoxSynergy (CC-BY 3.0)',
    hex_lines_level: 'Linhas {lines}  Nível {level}',
    swipe: 'Deslizar', tap: 'Tocar', flick: 'Lançar',
    gesture_move: 'mover', gesture_rotate: 'girar',
    gesture_drop: 'soltar', gesture_hold: 'segurar',
    settings_title: 'AJUSTES', settings_done: 'PRONTO',
    settings_game_music: 'Música', settings_touch_sounds: 'Sons de toque',
    settings_haptics: 'Vibração', settings_haptics_hint: 'A vibração pode não funcionar em todos os aparelhos',
    settings_haptic_off: 'Off', settings_haptic_light: 'Fraca',
    settings_haptic_medium: 'Média', settings_haptic_strong: 'Forte',
    settings_sensitivity: 'Sensibilidade',
    fullscreen: 'Tela cheia', pause: 'Pausar', copy_url: 'Copiar URL',
    level_minus: 'Baixar nível', level_plus: 'Subir nível',
    share_text: 'Hex-stacker multijogador. Joga com amigos, sem instalação.',
  },

  es: {
    // Web display
    hud_hold: 'Reserva',
    hud_next: 'Siguiente',
    hud_empty: 'Vacío',
    hud_level: 'Nv. {level}',
    hud_lock: 'Al fijar',
    hud_rows: { one: '+{count} fila', other: '+{count} filas' },
    lobby_scan: 'Escanea para jugar',
    lobby_count: { one: '{count} jugador', other: '{count} jugadores' },
    round_winner: '¡Gana {name}!',
    local_scores: 'Récords locales',
    welcome_players: '1–8 jugadores',
    welcome_phone: 'Juega con tu móvil',
    lobby_start: 'Empezar partida',
    hold: 'HOLD', next: 'NEXT', level: 'NIVEL', lines: 'LÍNEAS',
    ko: 'K.O.', go: '¡YA!', scan_to_rejoin: 'ESCANEA',
    triple: '¡TRIPLE!', double: 'DOBLE',
    scan_hint: 'Escanea el código con tu móvil',
    waiting_for_players: 'Esperando jugadores',
    start_n_players: { one: 'INICIAR ({count} jugador)', other: 'INICIAR ({count} jugadores)' },
    start: 'INICIAR', start_new_game: 'NUEVA PARTIDA', watch_trailer: 'Ver tráiler', trailer_dialog_title: 'Tráiler del juego', close: 'Cerrar',
    badge_apple_tv: 'Consíguelo en Apple TV', badge_google_play: 'Disponible en Google Play',
    play_again: 'Jugar de nuevo',
    new_game: 'Nueva partida',
    leave_game: 'Salir de la partida', rename: 'Cambiar nombre', back: 'Atrás',
    continue_btn: 'Continuar',
    reconnect: 'RECONECTAR', join: 'UNIRSE',
    share_aria: 'Compartir hexstacker.com',
    reconnecting: 'RECONECTANDO', disconnected: 'DESCONECTADO',
    connecting: 'CONECTANDO',
    loading: 'Cargando...',
    attempt_n_of_m: 'Intento {attempt} de {max}',
    display_reconnecting: 'Pantalla reconectando...',
    bad_connection: 'Mala conexión',
    report_bad_latency: 'Informar mala latencia',
    relay_server_status_label: 'Estado del servidor relay',
    paused: 'PAUSA', room_not_found: 'Sala no encontrada', game_full: 'Sala llena',
    game_ended: 'Partida finalizada',
    chip_players: '1–8', chip_players_sub: 'Jugadores',
    chip_browser: 'Navegador', chip_browser_sub: 'o app de TV',
    chip_controller: 'Móvil', chip_controller_sub: 'Como mando',
    chip_rounds: '3 min', chip_rounds_sub: 'Por partida',
    banner_open_large: 'Abre en pantalla grande',
    device_choice_continue: 'Continuar en este dispositivo',
    app_offer_title: 'Mejor en la app',
    app_offer_size: 'Menos de 5 MB',
    app_offer_get: 'Descargar la app',
    app_offer_browser: 'Jugar en el navegador',
    game_in_progress: 'Partida en curso. Espera la próxima.',
    waiting_for_host_to_start: 'Esperando a {name}...',
    waiting_for_host_to_continue: 'Esperando a {name}...',
    n_lines: { one: '{count} línea', other: '{count} líneas' },
    level_n: 'Nivel {level}', player: 'Jugador', level_heading: 'Nivel',
    new_player: 'Nuevo jugador',
    leaderboard_heading: 'Récords', leaderboard_record: 'Récord',
    leaderboard_alltime: 'General', leaderboard_monthly: 'Mensual',
    leaderboard_round: 'Esta partida', leaderboard_new_best: 'Nuevo récord',
    leaderboard_yours: 'Tus récords',
    color_choose: 'Elegir color {n}',
    color_choose_heading: 'Elige tu color', color_close: 'Cerrar',
    enter_name: 'Escribe tu nombre...', copied: 'Copiado', touchpad: 'Touchpad',
    privacy: 'Privacidad', imprint: 'Aviso legal',
    licenses_title: 'Licencias',
    hex_lines_level: 'Líneas {lines}  Nivel {level}',
    swipe: 'Deslizar', tap: 'Tocar', flick: 'Lanzar',
    gesture_move: 'mover', gesture_rotate: 'girar',
    stacked_by: 'Creado por Tim', music_by: 'Música de FoxSynergy (CC-BY 3.0)',
    gesture_drop: 'soltar', gesture_hold: 'guardar',
    settings_title: 'AJUSTES', settings_done: 'LISTO',
    settings_game_music: 'Música', settings_touch_sounds: 'Sonidos táctiles',
    settings_haptics: 'Vibración', settings_haptics_hint: 'La vibración puede no funcionar en todos los dispositivos',
    settings_haptic_off: 'Off', settings_haptic_light: 'Suave',
    settings_haptic_medium: 'Media', settings_haptic_strong: 'Fuerte',
    settings_sensitivity: 'Sensibilidad',
    fullscreen: 'Pantalla completa', pause: 'Pausa', copy_url: 'Copiar URL',
    level_minus: 'Bajar nivel', level_plus: 'Subir nivel',
    share_text: 'Hex-stacker multijugador. Juega con amigos, sin instalar.',
  },

  zh: {
    // Web display
    hud_hold: '暂存',
    hud_next: '下一个',
    hud_empty: '空',
    hud_level: '等级 {level}',
    hud_lock: '落定时',
    hud_rows: '+{count} 行',
    lobby_scan: '扫码加入',
    lobby_count: '{count} 位玩家',
    round_winner: '{name} 获胜！',
    local_scores: '本地高分',
    welcome_players: '1–8 位玩家',
    welcome_phone: '用手机玩',
    lobby_start: '开始游戏',
    hold: '暂存', next: '下一个', level: '等级', lines: '行数',
    ko: 'K.O.', go: '开始', scan_to_rejoin: '扫码',
    triple: '三连消!', double: '二连消',
    scan_hint: '用手机扫描二维码',
    waiting_for_players: '等待玩家加入',
    start_n_players: { other: '开始 ({count} 位玩家)' },
    start: '开始', start_new_game: '开始新游戏', watch_trailer: '观看预告片', trailer_dialog_title: '游戏预告片', close: '关闭',
    badge_apple_tv: 'Apple TV 下载', badge_google_play: '去商店下载 Google Play',
    play_again: '再来一局',
    new_game: '新游戏',
    leave_game: '离开游戏', rename: '修改名字', back: '返回',
    continue_btn: '继续',
    reconnect: '重新连接', join: '加入',
    share_aria: '分享 hexstacker.com',
    reconnecting: '正在重连', disconnected: '已断开连接',
    connecting: '正在连接',
    loading: '加载中...',
    attempt_n_of_m: '第 {attempt} 次尝试，共 {max} 次',
    display_reconnecting: '显示屏正在重连...',
    bad_connection: '连接不佳',
    report_bad_latency: '报告高延迟',
    relay_server_status_label: '中继服务器状态',
    paused: '已暂停', room_not_found: '房间未找到', game_full: '房间已满',
    game_ended: '游戏已结束',
    chip_players: '1–8', chip_players_sub: '玩家',
    chip_browser: '浏览器', chip_browser_sub: '或电视应用',
    chip_controller: '手机', chip_controller_sub: '当控制器',
    chip_rounds: '3 分钟', chip_rounds_sub: '每局',
    banner_open_large: '在大屏幕上打开',
    device_choice_continue: '在本设备继续',
    app_offer_title: '在 App 中体验更佳',
    app_offer_size: '不到 5 MB',
    app_offer_get: '获取 App',
    app_offer_browser: '在浏览器中玩',
    game_in_progress: '游戏中，等下一局',
    waiting_for_host_to_start: '等待 {name} 开始游戏',
    waiting_for_host_to_continue: '等待 {name} 继续',
    n_lines: { other: '{count} 行' },
    level_n: '等级 {level}', player: '玩家', level_heading: '等级',
    new_player: '新玩家',
    leaderboard_heading: '高分榜', leaderboard_record: '最高分',
    leaderboard_alltime: '总榜', leaderboard_monthly: '月榜',
    leaderboard_round: '本局', leaderboard_new_best: '新纪录',
    leaderboard_yours: '你的最高分',
    color_choose: '选择颜色 {n}',
    color_choose_heading: '选择你的颜色', color_close: '关闭',
    enter_name: '输入名字...', copied: '已复制', touchpad: '触控板', privacy: '隐私', imprint: '法律声明',
    licenses_title: '许可证',
    hex_lines_level: '行数 {lines}  等级 {level}',
    swipe: '滑动', tap: '点按', flick: '快划',
    gesture_move: '移动', gesture_rotate: '旋转',
    stacked_by: '开发：Tim', music_by: '音乐：FoxSynergy（CC-BY 3.0）',
    gesture_drop: '落下', gesture_hold: '暂存',
    settings_title: '设置', settings_done: '完成',
    settings_game_music: '游戏音乐', settings_touch_sounds: '触控声音',
    settings_haptics: '振动', settings_haptics_hint: '部分设备可能不支持振动',
    settings_haptic_off: '关', settings_haptic_light: '弱',
    settings_haptic_medium: '中', settings_haptic_strong: '强',
    settings_sensitivity: '灵敏度',
    fullscreen: '全屏', pause: '暂停', copy_url: '复制 URL',
    level_minus: '降低等级', level_plus: '提升等级',
    share_text: '多人六边形堆叠。和朋友一起玩，无需安装。',
  },

  ja: {
    // Web display
    hud_hold: 'ホールド',
    hud_next: '次',
    hud_empty: '空',
    hud_level: 'Lv {level}',
    hud_lock: '固定時',
    hud_rows: '+{count} 行',
    lobby_scan: 'スキャンして参加',
    lobby_count: '{count} 人',
    round_winner: '{name} の勝ち！',
    local_scores: 'ローカル記録',
    welcome_players: '1～8人',
    welcome_phone: 'スマホでプレイ',
    lobby_start: 'ゲーム開始',
    hold: 'ホールド', next: 'ネクスト', level: 'レベル', lines: 'ライン',
    ko: 'K.O.', go: 'GO', scan_to_rejoin: 'スキャン',
    triple: '3ライン!', double: '2ライン',
    scan_hint: 'スマホでコードをスキャン',
    waiting_for_players: 'プレイヤー待ってる',
    start_n_players: { other: 'スタート ({count}人)' },
    start: 'スタート', start_new_game: '新しいゲームを開始', watch_trailer: '予告編を見る', trailer_dialog_title: 'ゲーム予告編', close: '閉じる',
    badge_apple_tv: 'Apple TV からダウンロード', badge_google_play: 'Google Play で手に入れよう',
    play_again: 'もう一度',
    new_game: '新しいゲーム',
    leave_game: 'ゲームを退出', rename: '名前を変更', back: '戻る',
    continue_btn: '続ける',
    reconnect: '再接続', join: '参加',
    share_aria: 'hexstacker.com を共有',
    reconnecting: '再接続中', disconnected: '切断された',
    connecting: '接続中',
    loading: '読み込み中...',
    attempt_n_of_m: '再試行 {attempt}/{max}',
    display_reconnecting: 'ディスプレイ再接続中...',
    bad_connection: '接続不良',
    report_bad_latency: '遅延を報告',
    relay_server_status_label: 'リレーサーバーの状態',
    paused: '一時停止', room_not_found: 'ルームが見つからない', game_full: 'ルームが満員',
    game_ended: 'ゲーム終了',
    chip_players: '1〜8', chip_players_sub: 'プレイヤー',
    chip_browser: 'ブラウザ', chip_browser_sub: 'またはテレビアプリ',
    chip_controller: 'スマホ', chip_controller_sub: 'でプレイ',
    chip_rounds: '3分', chip_rounds_sub: '1ラウンド',
    banner_open_large: '大きな画面で開く',
    device_choice_continue: 'この端末で続ける',
    app_offer_title: 'アプリならもっと快適',
    app_offer_size: '5 MB未満',
    app_offer_get: 'アプリを入手',
    app_offer_browser: 'ブラウザで遊ぶ',
    game_in_progress: 'ゲーム中。次のゲームまで待ってね',
    waiting_for_host_to_start: '{name}が始めるのを待ってるよ',
    waiting_for_host_to_continue: '{name}が続けるのを待ってるよ',
    n_lines: { other: '{count}ライン' },
    level_n: 'レベル {level}', player: 'プレイヤー', level_heading: 'レベル',
    new_player: '新しいプレイヤー',
    leaderboard_heading: 'ハイスコア', leaderboard_record: 'ハイスコア',
    leaderboard_alltime: '総合', leaderboard_monthly: '月間',
    leaderboard_round: 'このラウンド', leaderboard_new_best: '自己ベスト更新',
    leaderboard_yours: 'あなたのハイスコア',
    color_choose: '色 {n} を選ぶ',
    color_choose_heading: '色を選んでください', color_close: '閉じる',
    enter_name: '名前を入力...', copied: 'コピー完了', touchpad: 'タッチパッド',
    privacy: 'プライバシー', imprint: '運営者情報',
    licenses_title: 'ライセンス',
    hex_lines_level: 'ライン {lines}  レベル {level}',
    swipe: 'スワイプ', tap: 'タップ', flick: 'フリック',
    gesture_move: '移動', gesture_rotate: '回転',
    stacked_by: '開発：Tim', music_by: '音楽：FoxSynergy（CC-BY 3.0）',
    gesture_drop: 'ドロップ', gesture_hold: 'ホールド',
    settings_title: '設定', settings_done: 'OK',
    settings_game_music: 'ゲーム音楽', settings_touch_sounds: 'タッチ音',
    settings_haptics: '振動', settings_haptics_hint: '端末によっては振動しないかも',
    settings_haptic_off: 'オフ', settings_haptic_light: '弱',
    settings_haptic_medium: '中', settings_haptic_strong: '強',
    settings_sensitivity: '感度',
    fullscreen: '全画面', pause: '一時停止', copy_url: 'URLをコピー',
    level_minus: 'レベルを下げる', level_plus: 'レベルを上げる',
    share_text: 'マルチプレイのヘックス積みゲーム。友達と、インストール不要。',
  },

  ko: {
    // Web display
    hud_hold: '보관',
    hud_next: '다음',
    hud_empty: '비어 있음',
    hud_level: 'Lv {level}',
    hud_lock: '고정 시',
    hud_rows: '+{count}줄',
    lobby_scan: '스캔하여 참가',
    lobby_count: '{count}명',
    round_winner: '{name} 승리!',
    local_scores: '로컬 최고 점수',
    welcome_players: '1~8명',
    welcome_phone: '휴대폰으로 플레이',
    lobby_start: '게임 시작',
    hold: '홀드', next: '다음', level: '레벨', lines: '줄',
    ko: 'K.O.', go: 'GO', scan_to_rejoin: '스캔',
    triple: '3줄!', double: '2줄',
    scan_hint: '휴대폰으로 코드를 스캔',
    waiting_for_players: '플레이어를 기다리는 중',
    start_n_players: { other: '시작 ({count}명)' },
    start: '시작', start_new_game: '새 게임 시작', watch_trailer: '예고편 보기', trailer_dialog_title: '게임 예고편', close: '닫기',
    badge_apple_tv: 'Apple TV에서 다운로드 하기', badge_google_play: 'Google Play에서 다운로드',
    play_again: '다시 하기',
    new_game: '새 게임',
    leave_game: '게임 나가기', rename: '이름 변경', back: '뒤로',
    continue_btn: '계속',
    reconnect: '재연결', join: '참가',
    share_aria: 'hexstacker.com 공유',
    reconnecting: '재연결 중', disconnected: '연결 끊김',
    connecting: '연결 중',
    loading: '로딩 중...',
    attempt_n_of_m: '시도 {attempt}/{max}',
    display_reconnecting: '디스플레이 재연결 중...',
    bad_connection: '연결 불량',
    report_bad_latency: '지연 신고',
    relay_server_status_label: '릴레이 서버 상태',
    paused: '일시정지', room_not_found: '방을 찾을 수 없어', game_full: '방이 가득 찼어',
    game_ended: '게임 끝',
    chip_players: '1~8', chip_players_sub: '플레이어',
    chip_browser: '브라우저', chip_browser_sub: '또는 TV 앱',
    chip_controller: '폰', chip_controller_sub: '컨트롤러로',
    chip_rounds: '3분', chip_rounds_sub: '한 판',
    banner_open_large: '큰 화면에서 열기',
    device_choice_continue: '이 기기에서 계속',
    app_offer_title: '앱에서 더 재밌어',
    app_offer_size: '5MB 미만',
    app_offer_get: '앱 받기',
    app_offer_browser: '브라우저에서 플레이',
    game_in_progress: '게임 중. 새 게임 기다려',
    waiting_for_host_to_start: '{name} 기다리는 중...',
    waiting_for_host_to_continue: '{name} 기다리는 중...',
    n_lines: { other: '{count}줄' },
    level_n: '레벨 {level}', player: '플레이어', level_heading: '레벨',
    new_player: '새 플레이어',
    leaderboard_heading: '최고 기록', leaderboard_record: '최고 기록',
    leaderboard_alltime: '전체', leaderboard_monthly: '월간',
    leaderboard_round: '이번 판', leaderboard_new_best: '신기록',
    leaderboard_yours: '내 최고 기록',
    color_choose: '색 {n} 선택',
    color_choose_heading: '색상을 선택하세요', color_close: '닫기',
    enter_name: '이름 입력...', copied: '복사됨', touchpad: '터치패드', privacy: '개인정보', imprint: '법적 고지',
    licenses_title: '라이선스',
    hex_lines_level: '줄 {lines}  레벨 {level}',
    swipe: '스와이프', tap: '탭', flick: '플릭',
    gesture_move: '이동', gesture_rotate: '회전',
    stacked_by: '개발: Tim', music_by: '음악: FoxSynergy (CC-BY 3.0)',
    gesture_drop: '드롭', gesture_hold: '홀드',
    settings_title: '설정', settings_done: '완료',
    settings_game_music: '게임 음악', settings_touch_sounds: '터치 소리',
    settings_haptics: '진동', settings_haptics_hint: '일부 기기에서는 진동이 안 될 수 있어',
    settings_haptic_off: '끔', settings_haptic_light: '약',
    settings_haptic_medium: '중', settings_haptic_strong: '강',
    settings_sensitivity: '감도',
    fullscreen: '전체화면', pause: '일시정지', copy_url: 'URL 복사',
    level_minus: '레벨 내려', level_plus: '레벨 올려',
    share_text: '멀티플레이 헥스 쌓기. 친구들과 함께, 설치 필요 없어.',
  },

  ru: {
    // Web display
    hud_hold: 'Запас',
    hud_next: 'Далее',
    hud_empty: 'Пусто',
    hud_level: 'Ур. {level}',
    hud_lock: 'При фиксации',
    hud_rows: { one: '+{count} ряд', few: '+{count} ряда', many: '+{count} рядов', other: '+{count} ряда' },
    lobby_scan: 'Сканируйте для входа',
    lobby_count: { one: '{count} игрок', few: '{count} игрока', many: '{count} игроков', other: '{count} игрока' },
    round_winner: 'Победа — {name}!',
    local_scores: 'Местные рекорды',
    welcome_players: '1–8 игроков',
    welcome_phone: 'Играйте с телефона',
    lobby_start: 'Начать игру',
    hold: 'ХОЛД', next: 'ДАЛЕЕ', level: 'УРОВЕНЬ', lines: 'ЛИНИИ',
    ko: 'K.O.', go: 'СТАРТ', scan_to_rejoin: 'СКАНИРУЙ',
    triple: 'TRIPLE!', double: 'DOUBLE',
    scan_hint: 'Сканируй код телефоном',
    waiting_for_players: 'Ждём игроков',
    start_n_players: {
      one: 'СТАРТ ({count} игрок)', few: 'СТАРТ ({count} игрока)',
      many: 'СТАРТ ({count} игроков)', other: 'СТАРТ ({count} игроков)'
    },
    start: 'СТАРТ', start_new_game: 'НОВАЯ ИГРА', watch_trailer: 'Смотреть трейлер', trailer_dialog_title: 'Трейлер игры', close: 'Закрыть',
    badge_apple_tv: 'Загрузите на Apple TV', badge_google_play: 'Скачать из Google Play',
    play_again: 'Играть снова',
    new_game: 'Новая игра',
    leave_game: 'Выйти из игры', rename: 'Изменить имя', back: 'Назад',
    continue_btn: 'Продолжить',
    reconnect: 'ПЕРЕПОДКЛЮЧИТЬСЯ', join: 'ВОЙТИ',
    share_aria: 'Поделиться hexstacker.com',
    reconnecting: 'ПЕРЕПОДКЛЮЧЕНИЕ', disconnected: 'ОТКЛЮЧЕНО',
    connecting: 'ПОДКЛЮЧЕНИЕ',
    loading: 'Загрузка...',
    attempt_n_of_m: 'Попытка {attempt} из {max}',
    display_reconnecting: 'Дисплей переподключается...',
    bad_connection: 'Плохое соединение',
    report_bad_latency: 'Сообщить о задержке',
    relay_server_status_label: 'Состояние сервера ретрансляции',
    paused: 'ПАУЗА', room_not_found: 'Комната не найдена', game_full: 'Комната заполнена',
    game_ended: 'Игра окончена',
    chip_players: '1–8', chip_players_sub: 'Игроков',
    chip_browser: 'Браузер', chip_browser_sub: 'или ТВ-приложение',
    chip_controller: 'Телефон', chip_controller_sub: 'Как геймпад',
    chip_rounds: '3 мин', chip_rounds_sub: 'На матч',
    banner_open_large: 'Открой на большом экране',
    device_choice_continue: 'Продолжить на этом устройстве',
    app_offer_title: 'Лучше в приложении',
    app_offer_size: 'Менее 5 МБ',
    app_offer_get: 'Скачать приложение',
    app_offer_browser: 'Играть в браузере',
    game_in_progress: 'Игра идёт. Жди новую.',
    waiting_for_host_to_start: 'Ждём {name}...',
    waiting_for_host_to_continue: 'Ждём {name}...',
    n_lines: {
      one: '{count} линия', few: '{count} линии',
      many: '{count} линий', other: '{count} линий'
    },
    level_n: 'Уровень {level}', player: 'Игрок', level_heading: 'Уровень',
    new_player: 'Новый игрок',
    leaderboard_heading: 'Рекорды', leaderboard_record: 'Рекорд',
    leaderboard_alltime: 'За всё время', leaderboard_monthly: 'За месяц',
    leaderboard_round: 'Этот матч', leaderboard_new_best: 'Новый рекорд',
    leaderboard_yours: 'Твои рекорды',
    color_choose: 'Выбрать цвет {n}',
    color_choose_heading: 'Выберите цвет', color_close: 'Закрыть',
    enter_name: 'Введи имя...', copied: 'Скопировано', touchpad: 'Тачпад',
    privacy: 'Конфиденциальность', imprint: 'Выходные данные',
    licenses_title: 'Лицензии',
    hex_lines_level: 'Линии {lines}  Уровень {level}',
    swipe: 'Свайп', tap: 'Нажатие', flick: 'Смахивание',
    gesture_move: 'двигать', gesture_rotate: 'вращать',
    stacked_by: 'Разработка: Tim', music_by: 'Музыка: FoxSynergy (CC-BY 3.0)',
    gesture_drop: 'бросать', gesture_hold: 'держать',
    settings_title: 'НАСТРОЙКИ', settings_done: 'ГОТОВО',
    settings_game_music: 'Музыка', settings_touch_sounds: 'Звуки касаний',
    settings_haptics: 'Вибрация', settings_haptics_hint: 'Вибрация работает не на всех устройствах',
    settings_haptic_off: 'Выкл', settings_haptic_light: 'Слабо',
    settings_haptic_medium: 'Средне', settings_haptic_strong: 'Сильно',
    settings_sensitivity: 'Чувствительность',
    fullscreen: 'Полный экран', pause: 'Пауза', copy_url: 'Скопировать URL',
    level_minus: 'Уменьшить уровень', level_plus: 'Повысить уровень',
    share_text: 'Многопользовательский хекс-стакер. Играй с друзьями, без установки.',
  },

  it: {
    // Web display
    hud_hold: 'Riserva',
    hud_next: 'Prossimo',
    hud_empty: 'Vuoto',
    hud_level: 'Liv. {level}',
    hud_lock: 'Al blocco',
    hud_rows: { one: '+{count} riga', other: '+{count} righe' },
    lobby_scan: 'Scansiona per giocare',
    lobby_count: { one: '{count} giocatore', other: '{count} giocatori' },
    round_winner: 'Vince {name}!',
    local_scores: 'Record locali',
    welcome_players: '1–8 giocatori',
    welcome_phone: 'Gioca con il telefono',
    lobby_start: 'Inizia partita',
    hold: 'HOLD', next: 'NEXT', level: 'LIVELLO', lines: 'LINEE',
    ko: 'K.O.', go: 'VIA!', scan_to_rejoin: 'SCANSIONA',
    triple: 'TRIPLE!', double: 'DOUBLE',
    scan_hint: 'Scansiona il codice con il telefono',
    waiting_for_players: 'In attesa di giocatori',
    start_n_players: { one: 'AVVIA ({count} giocatore)', other: 'AVVIA ({count} giocatori)' },
    start: 'AVVIA', start_new_game: 'NUOVA PARTITA', watch_trailer: 'Guarda il trailer', trailer_dialog_title: 'Trailer del gioco', close: 'Chiudi',
    badge_apple_tv: 'Scarica su Apple TV', badge_google_play: 'Disponibile su Google Play',
    play_again: 'Gioca ancora',
    new_game: 'Nuova partita',
    leave_game: 'Esci dalla partita', rename: 'Cambia nome', back: 'Indietro',
    continue_btn: 'Continua',
    reconnect: 'RICONNETTI', join: 'UNISCITI',
    share_aria: 'Condividi hexstacker.com',
    reconnecting: 'RICONNESSIONE', disconnected: 'DISCONNESSO',
    connecting: 'CONNESSIONE',
    loading: 'Caricamento...',
    attempt_n_of_m: 'Tentativo {attempt} di {max}',
    display_reconnecting: 'Display in riconnessione...',
    bad_connection: 'Connessione scarsa',
    report_bad_latency: 'Segnala alta latenza',
    relay_server_status_label: 'Stato del server relay',
    paused: 'IN PAUSA', room_not_found: 'Stanza non trovata', game_full: 'Stanza piena',
    game_ended: 'Partita terminata',
    chip_players: '1–8', chip_players_sub: 'Giocatori',
    chip_browser: 'Browser', chip_browser_sub: 'o app TV',
    chip_controller: 'Telefono', chip_controller_sub: 'Come controller',
    chip_rounds: '3 min', chip_rounds_sub: 'A partita',
    banner_open_large: 'Apri su schermo grande',
    device_choice_continue: 'Continua su questo dispositivo',
    app_offer_title: 'Meglio nell\'app',
    app_offer_size: 'Meno di 5 MB',
    app_offer_get: 'Scarica l\'app',
    app_offer_browser: 'Gioca nel browser',
    game_in_progress: 'Partita in corso. Aspetta la prossima.',
    waiting_for_host_to_start: 'In attesa di {name}...',
    waiting_for_host_to_continue: 'In attesa di {name}...',
    n_lines: { one: '{count} linea', other: '{count} linee' },
    level_n: 'Livello {level}', player: 'Giocatore', level_heading: 'Livello',
    new_player: 'Nuovo giocatore',
    leaderboard_heading: 'Record', leaderboard_record: 'Record',
    leaderboard_alltime: 'Generale', leaderboard_monthly: 'Mensile',
    leaderboard_round: 'Questa partita', leaderboard_new_best: 'Nuovo record',
    leaderboard_yours: 'I tuoi record',
    color_choose: 'Scegli il colore {n}',
    color_choose_heading: 'Scegli il tuo colore', color_close: 'Chiudi',
    enter_name: 'Scrivi il nome...', copied: 'Copiato', touchpad: 'Touchpad',
    privacy: 'Privacy', imprint: 'Note legali',
    licenses_title: 'Licenze',
    stacked_by: 'Creato da Tim', music_by: 'Musica di FoxSynergy (CC-BY 3.0)',
    hex_lines_level: 'Linee {lines}  Livello {level}',
    swipe: 'Scorrere', tap: 'Toccare', flick: 'Lanciare',
    gesture_move: 'muovere', gesture_rotate: 'ruotare',
    gesture_drop: 'rilasciare', gesture_hold: 'tenere',
    settings_title: 'IMPOSTAZIONI', settings_done: 'OK',
    settings_game_music: 'Musica', settings_touch_sounds: 'Suoni touch',
    settings_haptics: 'Vibrazione', settings_haptics_hint: 'La vibrazione non funziona su tutti i dispositivi',
    settings_haptic_off: 'Off', settings_haptic_light: 'Lieve',
    settings_haptic_medium: 'Media', settings_haptic_strong: 'Forte',
    settings_sensitivity: 'Sensibilità',
    fullscreen: 'Schermo intero', pause: 'Pausa', copy_url: 'Copia URL',
    level_minus: 'Diminuisci livello', level_plus: 'Aumenta livello',
    share_text: 'Hex-stacker multigiocatore. Gioca con gli amici, senza installare.',
  },

  tr: {
    // Web display
    hud_hold: 'Sakla',
    hud_next: 'Sıradaki',
    hud_empty: 'Boş',
    hud_level: 'Sv. {level}',
    hud_lock: 'Kilitlenince',
    hud_rows: '+{count} satır',
    lobby_scan: 'Katılmak için tara',
    lobby_count: '{count} oyuncu',
    round_winner: '{name} kazandı!',
    local_scores: 'Yerel rekorlar',
    welcome_players: '1–8 oyuncu',
    welcome_phone: 'Telefonunla oyna',
    lobby_start: 'Oyunu başlat',
    hold: 'HOLD', next: 'NEXT', level: 'SEVİYE', lines: 'SATIR',
    ko: 'K.O.', go: 'BAŞLA!', scan_to_rejoin: 'TARA',
    triple: 'ÜÇLÜ!', double: 'İKİLİ',
    scan_hint: 'Kodu telefonunla tara',
    waiting_for_players: 'Oyuncular bekleniyor',
    start_n_players: { one: 'BAŞLAT ({count} oyuncu)', other: 'BAŞLAT ({count} oyuncu)' },
    start: 'BAŞLAT', start_new_game: 'YENİ OYUN BAŞLAT', watch_trailer: 'Fragmanı izle', trailer_dialog_title: 'Oyun fragmanı', close: 'Kapat',
    badge_apple_tv: 'Apple TV\'den İndirin', badge_google_play: 'Google Play\'den İndirin',
    play_again: 'Tekrar oyna',
    new_game: 'Yeni oyun',
    leave_game: 'Oyundan çık', rename: 'Adı değiştir', back: 'Geri',
    continue_btn: 'Devam',
    reconnect: 'YENİDEN BAĞLAN', join: 'KATIL',
    share_aria: 'hexstacker.com paylaş',
    reconnecting: 'YENİDEN BAĞLANIYOR', disconnected: 'BAĞLANTI KESİLDİ',
    connecting: 'BAĞLANIYOR',
    loading: 'Yükleniyor...',
    attempt_n_of_m: 'Deneme {attempt}/{max}',
    display_reconnecting: 'Ekran yeniden bağlanıyor...',
    bad_connection: 'Kötü bağlantı',
    report_bad_latency: 'Yüksek gecikme bildir',
    relay_server_status_label: 'Aktarıcı sunucu durumu',
    paused: 'DURAKLATILDI', room_not_found: 'Oda bulunamadı', game_full: 'Oda dolu',
    game_ended: 'Oyun sona erdi',
    chip_players: '1–8', chip_players_sub: 'Oyuncu',
    chip_browser: 'Tarayıcı', chip_browser_sub: 'veya TV uygulaması',
    chip_controller: 'Telefon', chip_controller_sub: 'Kumanda olarak',
    chip_rounds: '3 dk', chip_rounds_sub: 'Maç başına',
    banner_open_large: 'Büyük ekranda aç',
    device_choice_continue: 'Bu cihazda devam et',
    app_offer_title: 'Uygulamada daha iyi',
    app_offer_size: 'En fazla 5 MB',
    app_offer_get: 'Uygulamayı indir',
    app_offer_browser: 'Tarayıcıda oyna',
    game_in_progress: 'Oyun devam ediyor. Yeni oyunu bekle.',
    waiting_for_host_to_start: '{name} oyunu başlatana kadar bekle',
    waiting_for_host_to_continue: '{name} devam edene kadar bekle',
    n_lines: { one: '{count} satır', other: '{count} satır' },
    level_n: 'Seviye {level}', player: 'Oyuncu', level_heading: 'Seviye',
    new_player: 'Yeni oyuncu',
    leaderboard_heading: 'Rekorlar', leaderboard_record: 'Rekor',
    leaderboard_alltime: 'Tüm zamanlar', leaderboard_monthly: 'Aylık',
    leaderboard_round: 'Bu maç', leaderboard_new_best: 'Yeni rekor',
    leaderboard_yours: 'Rekorların',
    color_choose: 'Renk {n} seç',
    color_choose_heading: 'Rengini seç', color_close: 'Kapat',
    enter_name: 'İsim gir...', copied: 'Kopyalandı', touchpad: 'Touchpad',
    privacy: 'Gizlilik', imprint: 'Künye',
    licenses_title: 'Lisanslar',
    stacked_by: 'Yapımcı: Tim', music_by: 'Müzik: FoxSynergy (CC-BY 3.0)',
    hex_lines_level: 'Satır {lines}  Seviye {level}',
    swipe: 'Kaydır', tap: 'Dokun', flick: 'Fırlat',
    gesture_move: 'hareket ettir', gesture_rotate: 'döndür',
    gesture_drop: 'bırak', gesture_hold: 'tut',
    settings_title: 'AYARLAR', settings_done: 'TAMAM',
    settings_game_music: 'Oyun müziği', settings_touch_sounds: 'Dokunma sesleri',
    settings_haptics: 'Titreşim', settings_haptics_hint: 'Titreşim her cihazda çalışmayabilir',
    settings_haptic_off: 'Kapalı', settings_haptic_light: 'Hafif',
    settings_haptic_medium: 'Orta', settings_haptic_strong: 'Güçlü',
    settings_sensitivity: 'Hassasiyet',
    fullscreen: 'Tam ekran', pause: 'Duraklat', copy_url: 'URL\'yi kopyala',
    level_minus: 'Seviyeyi azalt', level_plus: 'Seviyeyi artır',
    share_text: 'Çok oyunculu hex dizme. Arkadaşlarınla oyna, kurulum yok.',
  }
};

// --- Internal state ---
var _locale = 'en';
var _strings = LOCALES.en;
var _pluralRules = null;

function _initRules() {
  if (typeof Intl !== 'undefined' && Intl.PluralRules) {
    try {
      _pluralRules = new Intl.PluralRules(_locale);
    } catch (e) {
      _pluralRules = null;
    }
  }
}

// The TV catalogues share the original labels. Apply casing once for
// the web, before interpolation, so names and acronyms keep their spelling.
function webLabels(locale) {
  var labels = Object.assign({}, LOCALES[locale]);
  for (var key of ['join', 'reconnect', 'connecting', 'reconnecting', 'disconnected',
                   'paused', 'settings_title', 'settings_done', 'scan_to_rejoin']) {
    var text = labels[key];
    if (text && text !== 'OK') labels[key] = text[0] + text.slice(1).toLocaleLowerCase(locale);
  }
  if (locale === 'en') {
    Object.assign(labels, {
      new_game: 'New game', play_again: 'Play again', leave_game: 'Leave game',
      game_in_progress: 'Game in progress. Please wait for the next round.',
      bad_connection: 'Bad connection', room_not_found: 'Room not found', game_full: 'Room is full',
      settings_game_music: 'Game music', settings_touch_sounds: 'Touch sounds'
    });
  }
  return labels;
}

/**
 * Set the active locale. Falls back to 'en' if the locale is unknown.
 * @param {string} lang - Language code (e.g. 'en', 'de', 'fr-CA')
 */
function setLocale(lang) {
  var code = (lang || 'en').toLowerCase().split('-')[0];
  if (!LOCALES[code]) code = 'en';
  _locale = code;
  _strings = webLabels(code);
  _initRules();
}

/** @returns {string} Current locale code */
function getLocale() { return _locale; }

/**
 * Look up a translated string by key, with optional interpolation and plural selection.
 *
 * @param {string} key - Translation key
 * @param {Object} [params] - Interpolation params. If `params.count` is set and the
 *   value is an object with plural categories, the correct form is selected via Intl.PluralRules.
 * @returns {string} Translated string, or the key itself if not found
 */
function t(key, params) {
  var val = _strings[key];
  if (val === undefined) val = LOCALES.en[key];
  if (val === undefined) return key;

  // Plural selection: value is { one: '...', other: '...' } and params.count is provided
  if (typeof val === 'object') {
    var cat = (params && params.count !== undefined && _pluralRules)
      ? _pluralRules.select(params.count)
      : (params && params.count === 1 ? 'one' : 'other');
    val = val[cat] || val.other || '';
  }

  // Parameter interpolation: {paramName} → params.paramName
  if (typeof val === 'string' && params) {
    return val.replace(/\{(\w+)\}/g, function(match, k) {
      return params[k] !== undefined ? params[k] : match;
    });
  }

  return val;
}

/**
 * Translate all static HTML elements with data-i18n, data-i18n-placeholder,
 * or data-i18n-title attributes.
 *
 * SECURITY: data-i18n-html renders the locale string as HTML via innerHTML.
 * It is ONLY safe because locale strings are hardcoded developer content in
 * this file. Do NOT pass user input, server-provided strings, or any
 * untrusted content through a data-i18n-html key. Doing so is XSS. Prefer
 * data-i18n (uses textContent) for any string that could include external
 * data, and keep the set of data-i18n-html keys minimal.
 */
function translatePage() {
  if (typeof document === 'undefined') return;

  var els = document.querySelectorAll('[data-i18n]');
  for (var i = 0; i < els.length; i++) {
    els[i].textContent = t(els[i].getAttribute('data-i18n'));
  }

  var phs = document.querySelectorAll('[data-i18n-placeholder]');
  for (var j = 0; j < phs.length; j++) {
    phs[j].placeholder = t(phs[j].getAttribute('data-i18n-placeholder'));
  }

  var arias = document.querySelectorAll('[data-i18n-aria-label]');
  for (var a = 0; a < arias.length; a++) {
    arias[a].setAttribute('aria-label', t(arias[a].getAttribute('data-i18n-aria-label')));
  }

  // data-i18n-html renders the locale string as HTML. Only use for trusted
  // locale content. Never pass user input through this attribute.
  var htmlEls = document.querySelectorAll('[data-i18n-html]');
  for (var h = 0; h < htmlEls.length; h++) {
    htmlEls[h].innerHTML = t(htmlEls[h].getAttribute('data-i18n-html'));
  }

  // data-i18n-title: sets textContent on the <title> element, sets the
  // `title` attribute (hover tooltip) on any other element.
  var titleEls = document.querySelectorAll('[data-i18n-title]');
  for (var k = 0; k < titleEls.length; k++) {
    var titleEl = titleEls[k];
    var translated = t(titleEl.getAttribute('data-i18n-title'));
    if (titleEl.tagName === 'TITLE') {
      titleEl.textContent = translated;
    } else {
      titleEl.setAttribute('title', translated);
    }
  }

  document.documentElement.lang = _locale;
}

/**
 * Auto-detect locale from URL param → navigator.language → 'en'.
 */
function detectLocale() {
  var lang = null;

  // 1. URL parameter ?lang=xx
  if (typeof URLSearchParams !== 'undefined' && typeof location !== 'undefined') {
    try { lang = new URLSearchParams(location.search).get('lang'); } catch (e) { /* ignore */ }
  }

  // 2. Browser language
  if (!lang && typeof navigator !== 'undefined' && navigator.language) {
    lang = navigator.language;
  }

  setLocale(lang || 'en');
}

// Auto-detect locale on load
detectLocale();

// Translate static HTML elements (scripts are at end of <body>, so DOM is ready)
translatePage();

// Export for both Node.js and browser
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { t: t, setLocale: setLocale, getLocale: getLocale, translatePage: translatePage, detectLocale: detectLocale, LOCALES: LOCALES };
}
