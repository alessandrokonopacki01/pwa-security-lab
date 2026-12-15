
import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.4.0/dist/esm/chess.js';

import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';

import {
    getAuth,
    signInAnonymously
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';

import {
    getDatabase,
    ref,
    get,
    set,
    onValue,
    runTransaction
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js';

// CONFIGURAÇÃO DO FIREBASE

const firebaseConfig = {
    apiKey: "AIzaSyAf85TkKmIESoBwSTBSm0Sp9q8qtv7gJN8",
    authDomain: "xadrez-7c253.firebaseapp.com",
    databaseURL: "https://xadrez-7c253-default-rtdb.firebaseio.com",
    projectId: "xadrez-7c253",
    storageBucket: "xadrez-7c253.firebasestorage.app",
    messagingSenderId: "597297284643",
    appId: "1:597297284643:web:215965e166ce69232a9396"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

const $ = id => document.getElementById(id);

let chess = new Chess();

const glyph = {
    w: {
        p: '♙',
        n: '♘',
        b: '♗',
        r: '♖',
        q: '♕',
        k: '♔'
    },
    b: {
        p: '♟︎',
        n: '♞',
        b: '♝',
        r: '♜',
        q: '♛',
        k: '♚'
    }
};

const names = {
    p: 'peão',
    n: 'cavalo',
    b: 'bispo',
    r: 'torre',
    q: 'dama',
    k: 'rei'
};

let color = 'w';
let orientation = 'w';
let selected = null;
let choices = [];
let ready = false;
let role = null;

let roomId = '';
let roomRef = null;
let unsubscribe = null;

let connected = false;
let busy = false;
let sending = false;
let validRoom = false;

let encoded = 'S';
let deferredInstall = null;

const roomPattern = /^duelo-[0-9a-f]{32}$/;

const uid = () => auth.currentUser?.uid;

function status(message, kind = '') {
    $('status').textContent = message;
    $('dot').className = 'dot ' + kind;
}

const playerName = c =>
    c === 'w' ? 'Brancas' : 'Pretas';

const canPlay = () =>
    ready &&
    connected &&
    !sending &&
    chess.turn() === color &&
    !chess.isGameOver();

// RENDERIZAÇÃO DO TABULEIRO

function render() {

    const files = orientation === 'w'
        ? 'abcdefgh'
        : 'hgfedcba';

    const ranks = orientation === 'w'
        ? '87654321'
        : '12345678';

    const history = chess.history({
        verbose: true
    });

    const last = history.at(-1);
    const board = $('board');

    board.replaceChildren();

    for (const [ri, rank] of [...ranks].entries()) {

        for (const [fi, file] of [...files].entries()) {

            const square = file + rank;
            const piece = chess.get(square);

            const btn = document.createElement('button');

            const light =
                (file.charCodeAt(0) - 97 + Number(rank)) % 2 === 0;

            btn.type = 'button';

            btn.className = 'sq ' +
                (light ? 'light' : 'dark');

            btn.dataset.square = square;

            if (
                last &&
                (last.from === square || last.to === square)
            ) {
                btn.classList.add('last');
            }

            if (selected === square) {
                btn.classList.add('selected');
            }

            if (choices.some(m => m.to === square)) {

                btn.classList.add('target');

                if (piece) {
                    btn.classList.add('capture');
                }
            }

            btn.setAttribute(
                'aria-label',
                square + (
                    piece
                    ? ' ' + names[piece.type] +
                      ' ' + playerName(piece.color)
                    : ' vazia'
                )
            );

            if (piece) {

                const s = document.createElement('span');

                s.className = 'piece ' +
                    (piece.color === 'w' ? 'white' : 'black');

                s.textContent =
                    glyph[piece.color][piece.type];

                btn.append(s);
            }

            if (fi === 0) {

                const s = document.createElement('span');

                s.className = 'coord rank';
                s.textContent = rank;

                btn.append(s);
            }

            if (ri === 7) {

                const s = document.createElement('span');

                s.className = 'coord file';
                s.textContent = file;

                btn.append(s);
            }

            btn.addEventListener(
                'click',
                () => choose(square)
            );

            board.append(btn);
        }
    }

    const top = orientation === 'w' ? 'b' : 'w';

    $('topPlayer').textContent = playerName(top);
    $('topAvatar').textContent = glyph[top].k;

    $('bottomPlayer').textContent =
        playerName(orientation);

    $('bottomAvatar').textContent =
        glyph[orientation].k;

    $('topDetail').textContent = role
        ? (top === color ? 'Você' : 'Adversário')
        : 'Jogador';

    $('bottomDetail').textContent = role
        ? (orientation === color ? 'Você' : 'Adversário')
        : 'Jogador';

    let turn = playerName(chess.turn()) + ' jogam';

    let hint = ready
        ? (
            canPlay()
            ? 'Toque em uma peça e depois na casa de destino.'
            : 'Aguarde o lance do adversário.'
        )
        : 'Crie uma sala ou entre em uma partida para começar.';

    if (chess.isCheckmate()) {

        turn = 'Xeque-mate!';

        hint = playerName(
            chess.turn() === 'w' ? 'b' : 'w'
        ) + ' vencem.';

    } else if (chess.isGameOver()) {

        turn = 'Empate';

        hint = chess.isStalemate()
            ? 'Rei afogado.'
            : chess.isInsufficientMaterial()
            ? 'Material insuficiente.'
            : chess.isThreefoldRepetition()
            ? 'Repetição tripla.'
            : 'Regra dos 50 lances.';

    } else if (chess.isCheck()) {

        turn += ' · Xeque';
    }

    $('turn').textContent = turn;
    $('hint').textContent = hint;

    const list = $('history');

    list.replaceChildren();

    for (let i = 0; i < history.length; i += 2) {

        const li = document.createElement('li');

        li.textContent =
            history[i].san + '     ' +
            (history[i + 1]?.san || '');

        list.append(li);
    }

    list.scrollTop = list.scrollHeight;
}

// SELEÇÃO DAS PEÇAS

function choose(square) {

    if (!canPlay()) return;

    const piece = chess.get(square);

    const matches = choices.filter(
        m => m.to === square
    );

    if (matches.length > 1) {

        const d = $('promotionOptions');

        d.replaceChildren();

        for (const m of matches) {

            const b = document.createElement('button');

            b.textContent = glyph[color][m.promotion];

            b.setAttribute(
                'aria-label',
                names[m.promotion]
            );

            b.onclick = () => {

                $('promotion').close();

                play(m);
            };

            d.append(b);
        }

        $('promotion').showModal();

        return;
    }

    if (matches.length === 1) {

        play(matches[0]);

        return;
    }

    if (
        piece?.color === color &&
        selected !== square
    ) {

        selected = square;

        choices = chess.moves({
            square,
            verbose: true
        });

    } else {

        selected = null;
        choices = [];
    }

    render();
}

// RECONSTRUÇÃO DO HISTÓRICO

function replay(value) {

    if (
        typeof value !== 'string' ||
        value.length > 5001 ||
        !/^S(?:[a-h][1-8][a-h][1-8][qrbn-])*$/.test(value)
    ) {
        throw Error('Histórico inválido.');
    }

    const game = new Chess();

    for (let i = 1; i < value.length; i += 5) {

        if (game.isGameOver()) {
            throw Error('Lance após o fim da partida.');
        }

        const m = value.slice(i, i + 5);

        game.move({
            from: m.slice(0, 2),
            to: m.slice(2, 4),
            ...(m[4] === '-'
                ? {}
                : { promotion: m[4] })
        });
    }

    return game;
}

// ESTADO DA CONEXÃO

function updateStatus() {

    if (!role) return;

    if (!connected) {

        status(
            'Sem conexão com o Firebase. Aguardando reconexão…',
            'error'
        );

    } else if (validRoom) {

        status(
            ready
                ? 'Partida conectada!'
                : 'Sala criada. Aguardando adversário…',

            ready ? 'live' : ''
        );
    }
}

// ENVIAR JOGADA AO FIREBASE

async function play(m) {

    if (!canPlay()) return;

    if (encoded.length >= 5001) {

        status(
            'Limite de lances desta sala atingido.',
            'error'
        );

        return;
    }

    const before = encoded;

    const target = ref(
        db,
        `rooms/${roomId}/moves`
    );

    const active = roomId;

    const move =
        m.from +
        m.to +
        (m.promotion || '-');

    try {

        replay(before + move);

    } catch {

        status('Lance inválido.', 'error');

        return;
    }

    sending = true;
    selected = null;
    choices = [];

    render();

    try {

        const result = await runTransaction(

            target,

            current => {

                if (
                    current !== null &&
                    current !== before
                ) {
                    return;
                }

                return before + move;
            },

            {
                applyLocally: false
            }
        );

        if (
            active === roomId &&
            !result.committed
        ) {

            status(
                'O estado mudou. Tente novamente.',
                'error'
            );
        }

    } catch (e) {

        if (active === roomId) {

            status(
                'Não foi possível salvar o lance: ' +
                (e.code || e.message),

                'error'
            );
        }

    } finally {

        if (active === roomId) {

            sending = false;

            render();
        }
    }
}

// VALIDAR CÓDIGO DA SALA

function parseRoom(raw) {

    raw = raw.trim();

    if (raw.includes('#')) {
        raw = raw.slice(raw.lastIndexOf('#') + 1);
    }

    return roomPattern.test(raw)
        ? raw
        : '';
}

// ENTRAR NA SALA E ESCUTAR JOGADAS

function enterRoom(id, side) {

    roomId = id;

    roomRef = ref(db, `rooms/${id}`);

    role = side === 'w'
        ? 'host'
        : 'guest';

    color = side;
    orientation = side;

    validRoom = false;
    ready = false;
    encoded = 'S';

    chess = new Chess();

    $('lobby').hidden = true;
    $('exit').hidden = false;

    $('invitePanel').hidden = side !== 'w';

    $('roomCode').textContent = id;

    $('copy').textContent = 'Copiar convite';

    location.hash = id;

    status('Sincronizando partida…');

    render();

    unsubscribe = onValue(

        roomRef,

        snapshot => {

            if (roomId !== id) return;

            try {

                const room = snapshot.val();

                if (
                    !room ||
                    (side === 'w' ? room.white : room.black)
                    !== uid()
                ) {

                    throw Error('Sala indisponível.');
                }

                if (
                    !validRoom ||
                    room.moves !== encoded
                ) {

                    if (
                        validRoom &&
                        !room.moves.startsWith(encoded)
                    ) {

                        throw Error('Histórico alterado.');
                    }

                    chess = replay(room.moves);

                    encoded = room.moves;

                    selected = null;
                    choices = [];

                    if ($('promotion').open) {
                        $('promotion').close();
                    }
                }

                validRoom = true;

                ready = !!room.black;

                if (ready) {
                    $('invitePanel').hidden = true;
                }

                updateStatus();

                render();

            } catch (e) {

                validRoom = false;
                ready = false;

                status(e.message, 'error');

                render();
            }
        },

        error => {

            if (roomId === id) {

                validRoom = false;
                ready = false;

                status(
                    'Acesso à sala indisponível: ' +
                    error.code,

                    'error'
                );

                render();
            }
        }
    );
}

function setBusy(value) {

    busy = value;

    $('create').disabled = value;
    $('join').disabled = value;
}

// CRIAR PARTIDA

$('create').onclick = async () => {

    if (busy || role || !uid()) return;

    setBusy(true);

    status('Criando sala…');

    try {

        const id = 'duelo-' + Array.from(

            crypto.getRandomValues(
                new Uint8Array(16)
            ),

            v => v.toString(16).padStart(2, '0')

        ).join('');

        await set(

            ref(db, `rooms/${id}`),

            {
                white: uid(),
                moves: 'S'
            }
        );

        enterRoom(id, 'w');

    } catch (e) {

        status(
            'Falha ao criar sala: ' +
            (e.code || e.message),

            'error'
        );

    } finally {

        setBusy(false);
    }
};

// SEGUNDO JOGADOR

$('joinForm').onsubmit = async e => {

    e.preventDefault();

    if (busy || role || !uid()) return;

    const id = parseRoom($('room').value);

    if (!id) {

        status('Convite inválido.', 'error');

        return;
    }

    setBusy(true);

    status('Entrando na sala…');

    try {

        const target = ref(db, `rooms/${id}`);

        const room = (await get(target)).val();

        if (!room) {

            throw Error('Sala não encontrada.');
        }

        if (room.white === uid()) {

            enterRoom(id, 'w');

        } else if (room.black === uid()) {

            enterRoom(id, 'b');

        } else if (!room.black) {

            await set(
                ref(db, `rooms/${id}/black`),
                uid()
            );

            enterRoom(id, 'b');

        } else {

            throw Error('Sala ocupada.');
        }

    } catch (e) {

        status(
            'Não foi possível entrar: ' +
            (e.code || e.message),

            'error'
        );

    } finally {

        setBusy(false);
    }
};

// COPIAR CONVITE

$('copy').onclick = async () => {

    const url = new URL(location.href);

    url.hash = roomId;

    try {

        await navigator.clipboard.writeText(url.href);

        $('copy').textContent = 'Convite copiado!';

    } catch {

        $('roomCode').textContent = url.href;
    }
};

// GIRAR TABULEIRO

$('flip').onclick = () => {

    orientation = orientation === 'w'
        ? 'b'
        : 'w';

    render();
};

// SAIR DA SALA

$('exit').onclick = () => {

    unsubscribe?.();

    unsubscribe = null;
    roomRef = null;
    roomId = '';

    role = null;
    validRoom = false;
    ready = false;
    sending = false;

    color = 'w';
    orientation = 'w';

    selected = null;
    choices = [];

    encoded = 'S';

    chess = new Chess();

    if ($('promotion').open) {
        $('promotion').close();
    }

    history.replaceState(
        null,
        '',
        location.pathname + location.search
    );

    $('lobby').hidden = false;
    $('invitePanel').hidden = true;
    $('exit').hidden = true;

    $('room').value = '';

    status(
        'Pronto. Crie outra partida ou entre com um convite.'
    );

    render();
};

$('cancelPromotion').onclick = () => {

    $('promotion').close();
};

// INSTALAÇÃO DO PWA

window.addEventListener(
    'beforeinstallprompt',
    e => {

        e.preventDefault();

        deferredInstall = e;

        $('install').hidden = false;
    }
);

$('install').onclick = async () => {

    if (deferredInstall) {

        await deferredInstall.prompt();

        deferredInstall = null;

        $('install').hidden = true;
    }
};

if ('serviceWorker' in navigator) {

    navigator.serviceWorker
        .register('./sw.js')
        .catch(console.warn);
}

// VERIFICAR CONVITE

const invited = parseRoom(location.hash);

if (invited) {

    $('room').value = invited;
}

render();

// AUTENTICAÇÃO ANÔNIMA

async function boot() {

    try {

        await auth.authStateReady();

        if (!auth.currentUser) {

            await signInAnonymously(auth);
        }

        onValue(

            ref(db, '.info/connected'),

            snapshot => {

                connected = snapshot.val() === true;

                updateStatus();

                render();
            }
        );

        setBusy(false);

        status(

            invited
            ? 'Convite recebido. Toque em Entrar.'
            : 'Pronto. Crie uma partida ou entre com um convite.'
        );

    } catch (e) {

        status(

            'Falha na autenticação: ' +
            (e.code || e.message),

            'error'
        );

        console.error(e);
    }
}

boot();
