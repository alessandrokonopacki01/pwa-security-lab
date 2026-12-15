
import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.4.0/dist/esm/chess.js';

const $ = id => document.getElementById(id);
const chess = new Chess();

const glyph = {
    w: {p:'♙', n:'♘', b:'♗', r:'♖', q:'♕', k:'♔'},
    b: {p:'♟︎', n:'♞', b:'♝', r:'♜', q:'♛', k:'♚'}
};

const names = {
    p:'peão', n:'cavalo', b:'bispo',
    r:'torre', q:'dama', k:'rei'
};

let peer = null;
let conn = null;
let color = 'w';
let orientation = 'w';
let selected = null;
let choices = [];
let ready = false;
let role = null;
let roomId = '';
let timeout = null;
let helloTimer = null;
let deferredInstall = null;

const roomPattern = /^duelo-[0-9a-f]{32}$/;

const status = (message, kind = '') => {
    $('status').textContent = message;
    $('dot').className = 'dot ' + kind;
};

const diagnostics = message => {
    console.info('[Duelo de xadrez]', message);
};

function clearTimers() {
    clearTimeout(timeout);
    clearInterval(helloTimer);
    timeout = null;
    helloTimer = null;
}

const playerName = c => c === 'w' ? 'Brancas' : 'Pretas';

const canPlay = () =>
    ready &&
    conn?.open &&
    chess.turn() === color &&
    !chess.isGameOver();

function render() {
    const files = orientation === 'w'
        ? 'abcdefgh' : 'hgfedcba';

    const ranks = orientation === 'w'
        ? '87654321' : '12345678';

    const history = chess.history({verbose: true});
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
            btn.className = 'sq ' + (light ? 'light' : 'dark');
            btn.dataset.square = square;

            if (last && (last.from === square || last.to === square)) {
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
                    ? ' ' + names[piece.type] + ' ' + playerName(piece.color)
                    : ' vazia'
                )
            );

            if (piece) {
                const s = document.createElement('span');

                s.className = 'piece ' +
                    (piece.color === 'w' ? 'white' : 'black');

                s.textContent = glyph[piece.color][piece.type];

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

            btn.addEventListener('click', () => choose(square));

            board.append(btn);
        }
    }

    const top = orientation === 'w' ? 'b' : 'w';

    $('topPlayer').textContent = playerName(top);
    $('topAvatar').textContent = glyph[top].k;

    $('bottomPlayer').textContent = playerName(orientation);
    $('bottomAvatar').textContent = glyph[orientation].k;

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

function choose(square) {

    if (!canPlay()) return;

    const piece = chess.get(square);

    const matches = choices.filter(m => m.to === square);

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

    if (piece?.color === color && selected !== square) {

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

function play(m) {

    if (!canPlay()) return;

    const before = chess.fen();
    const ply = chess.history().length;

    const move = {
        from: m.from,
        to: m.to,
        ...(m.promotion ? {promotion: m.promotion} : {})
    };

    try {

        chess.move(move);

        conn.send({
            type: 'move',
            ply,
            before,
            move
        });

        selected = null;
        choices = [];

        render();

    } catch {

        if (chess.fen() !== before) {
            chess.undo();
        }

        status('Não foi possível enviar o lance.', 'error');

        render();
    }
}

function stop(message) {

    ready = false;

    clearTimers();

    selected = null;
    choices = [];

    if ($('promotion').open) {
        $('promotion').close();
    }

    status(message, 'error');

    render();
}

function connectionFailure(message) {

    diagnostics(message);

    stop(message);

    const old = conn;
    const oldPeer = peer;

    conn = null;
    peer = null;
    role = null;
    roomId = '';

    old?.close();
    oldPeer?.destroy();

    chess.reset();

    color = 'w';
    orientation = 'w';

    $('lobby').hidden = false;
    $('invitePanel').hidden = true;
    $('exit').hidden = true;

    render();
}

function bind(c) {

    conn = c;

    function opened() {

        if (conn !== c) return;

        diagnostics('Canal de dados aberto.');

        status('Canal aberto. Confirmando partida…');

        if (role === 'guest') {

            const hello = () => {

                if (conn === c && c.open && !ready) {

                    try {
                        c.send({type: 'hello'});
                    } catch {
                        connectionFailure(
                            'Não foi possível confirmar a partida.'
                        );
                    }
                }
            };

            clearInterval(helloTimer);

            helloTimer = setInterval(hello, 1000);

            hello();
        }
    }

    c.on('data', msg => {

        if (
            conn !== c ||
            !msg ||
            typeof msg !== 'object'
        ) return;

        if (msg.type === 'hello' && role === 'host') {

            if (!c.open) return;

            try {
                c.send({type: 'start'});
            } catch {
                connectionFailure('Falha ao confirmar a partida.');
                return;
            }

            if (!ready) {

                ready = true;

                clearTimers();

                status(
                    'Adversário conectado. Partida iniciada!',
                    'live'
                );

                render();
            }

            return;
        }

        if (
            msg.type === 'start' &&
            role === 'guest' &&
            !ready
        ) {

            ready = true;

            clearTimers();

            status(
                'Conectado! Você joga com as pretas.',
                'live'
            );

            render();

            return;
        }

        if (
            msg.type !== 'move' ||
            !ready ||
            chess.isGameOver() ||
            chess.turn() === color
        ) return;

        if (
            msg.ply !== chess.history().length ||
            msg.before !== chess.fen()
        ) {

            stop('Partida dessincronizada. Crie uma nova sala.');

            c.close();

            return;
        }

        const m = msg.move;

        if (
            !m ||
            typeof m.from !== 'string' ||
            typeof m.to !== 'string' ||
            !(/^[a-h][1-8]$/).test(m.from) ||
            !(/^[a-h][1-8]$/).test(m.to) ||
            !(
                m.promotion === undefined ||
                ['q', 'r', 'b', 'n'].includes(m.promotion)
            )
        ) return;

        try {

            chess.move({
                from: m.from,
                to: m.to,
                ...(m.promotion ? {promotion: m.promotion} : {})
            });

            selected = null;
            choices = [];

            render();

        } catch {

            stop('Lance inválido recebido. Partida interrompida.');

            c.close();
        }
    });

    c.on('open', opened);

    c.on('close', () => {

        if (conn === c) {

            connectionFailure(
                'Canal encerrado. Entre novamente ou crie outra sala.'
            );
        }
    });

    c.on('error', e => {

        if (conn === c) {

            connectionFailure(
                'Falha no canal de dados (' +
                (e?.type || 'webrtc') + ').'
            );
        }
    });

    if (c.open) opened();
}

function init(mode, id) {

    if (role) return;

    if (typeof window.Peer !== 'function') {

        status(
            'Biblioteca de conexão indisponível. Verifique a internet e recarregue.',
            'error'
        );

        return;
    }

    role = mode;
    roomId = id;

    color = mode === 'host' ? 'w' : 'b';
    orientation = color;

    $('lobby').hidden = true;
    $('exit').hidden = false;

    render();

    status('Conectando ao serviço de salas…');

    try {

        peer = mode === 'host'
            ? new window.Peer(id, {debug: 1})
            : new window.Peer({debug: 1});

    } catch {

        connectionFailure(
            'Não foi possível iniciar o serviço de salas.'
        );

        return;
    }

    const p = peer;

    timeout = setTimeout(() => {

        if (peer === p) {

            connectionFailure(
                'Servidor de salas não respondeu. Verifique a conexão à internet.'
            );
        }

    }, 20000);

    p.on('open', () => {

        if (peer !== p) return;

        clearTimers();

        diagnostics('Servidor de salas conectado.');

        if (mode === 'host') {

            $('invitePanel').hidden = false;

            $('roomCode').textContent = id;

            status('Sala criada. Aguardando seu adversário…');

        } else {

            status(
                'Servidor conectado. Abrindo canal com o adversário…'
            );

            timeout = setTimeout(() => {

                if (peer === p && !ready) {

                    connectionFailure(
                        'Tempo esgotado na conexão WebRTC ou confirmação da partida. Mantenha os dois aparelhos abertos.'
                    );
                }

            }, 45000);

            try {

                bind(p.connect(id, {
                    reliable: true,
                    serialization: 'json'
                }));

            } catch {

                connectionFailure(
                    'Não foi possível abrir o canal de dados.'
                );
            }
        }
    });

    p.on('connection', c => {

        if (peer !== p || mode !== 'host' || conn) {
            c.close();
            return;
        }

        status('Adversário encontrado. Abrindo canal de dados…');

        clearTimers();

        timeout = setTimeout(() => {

            if (peer === p && !ready) {

                connectionFailure(
                    'Adversário encontrado, mas o canal WebRTC não foi confirmado.'
                );
            }

        }, 45000);

        bind(c);
    });

    p.on('error', e => {

        if (peer !== p) return;

        const type = e?.type || 'erro';

        diagnostics('Erro PeerJS: ' + type);

        if (!ready) {

            connectionFailure(
                type === 'peer-unavailable'
                ? 'Sala não encontrada. Confira o convite e mantenha o criador online.'
                : 'Falha no serviço de salas ou WebRTC (' + type + ').'
            );
        }
    });

    p.on('disconnected', () => {

        if (peer === p && !ready) {

            connectionFailure(
                'Serviço de salas desconectado. Tente novamente.'
            );
        }
    });
}

function parseRoom(raw) {

    raw = raw.trim();

    if (raw.startsWith('#')) {

        raw = raw.slice(1);

    } else if (raw.includes('#')) {

        try {
            raw = new URL(raw).hash.slice(1);
        } catch {
            return '';
        }
    }

    return roomPattern.test(raw) ? raw : '';
}

$('create').onclick = () => {

    const a = new Uint8Array(16);

    crypto.getRandomValues(a);

    init(
        'host',
        'duelo-' + Array.from(
            a,
            x => x.toString(16).padStart(2, '0')
        ).join('')
    );
};

$('joinForm').onsubmit = e => {

    e.preventDefault();

    const id = parseRoom($('room').value);

    if (!id) {

        status(
            'Código de sala inválido. Cole o convite completo.',
            'error'
        );

        return;
    }

    init('guest', id);
};

$('copy').onclick = async () => {

    const url = new URL(location.href);

    url.hash = roomId;

    try {

        await navigator.clipboard.writeText(url.href);

        $('copy').textContent = 'Convite copiado!';

    } catch {

        $('roomCode').textContent = url.href;

        status('Copie o link exibido no painel.');
    }
};

$('flip').onclick = () => {

    orientation = orientation === 'w' ? 'b' : 'w';

    render();
};

$('exit').onclick = () => {

    conn?.close();
    peer?.destroy();

    location.hash = '';

    location.reload();
};

$('cancelPromotion').onclick = () => {
    $('promotion').close();
};

window.addEventListener('beforeinstallprompt', e => {

    e.preventDefault();

    deferredInstall = e;

    $('install').hidden = false;
});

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
        .catch(() => {});
}

const invited = parseRoom(location.hash.slice(1));

if (invited) {
    $('room').value = invited;
}

$('create').disabled = false;
$('join').disabled = false;

status(
    invited
    ? 'Convite recebido. Toque em Entrar.'
    : 'Pronto. Crie uma partida ou entre com um convite.'
);

render();
