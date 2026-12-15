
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


const responsePanel = document.createElement('form');

responsePanel.id = 'manualResponse';
responsePanel.className = 'panel';
responsePanel.hidden = true;

responsePanel.innerHTML = `
    <label for="answerCode">
        Resposta do segundo jogador
    </label>

    <textarea id="answerCode" rows="4" required
        style="width:100%;margin:10px 0"
        placeholder="Cole aqui o código de resposta">
    </textarea>

    <button type="submit">Confirmar conexão</button>
`;

$('invitePanel').after(responsePanel);

$('room').maxLength = 100000;
$('room').placeholder = 'Cole o convite recebido';
$('join').textContent = 'Gerar resposta';

$('roomCode').style.overflowWrap = 'anywhere';
$('roomCode').style.maxHeight = '100px';
$('roomCode').style.overflow = 'auto';

function readCode(raw, type) {

    const value = JSON.parse(raw.trim());

    if (
        value?.type !== type ||
        typeof value.sdp !== 'string' ||
        value.sdp.length > 60000 ||
        !/^m=application /m.test(value.sdp) ||
        /^m=(audio|video) /m.test(value.sdp)
    ) {
        throw new Error('Código de conexão inválido.');
    }

    return {
        type: value.type,
        sdp: value.sdp
    };
}

function waitICE(pc) {

    return new Promise((resolve, reject) => {

        if (pc.iceGatheringState === 'complete') {
            resolve();
            return;
        }

        const finish = () => {

            if (pc.iceGatheringState !== 'complete') return;

            clearTimeout(timer);

            pc.removeEventListener(
                'icegatheringstatechange', finish
            );

            resolve();
        };

        const timer = setTimeout(() => {

            pc.removeEventListener(
                'icegatheringstatechange', finish
            );

            reject(new Error(
                'Não foi possível preparar a conexão local.'
            ));

        }, 15000);

        pc.addEventListener(
            'icegatheringstatechange', finish
        );
    });
}

function attachChannel(dc) {

    const adapter = {

        get open() {
            return dc.readyState === 'open';
        },

        send(msg) {
            dc.send(JSON.stringify(msg));
        },

        close() {
            dc.close();
        },

        on(event, fn) {

            if (event === 'data') {

                dc.addEventListener('message', e => {

                    if (
                        typeof e.data !== 'string' ||
                        e.data.length > 4096
                    ) return;

                    let msg;

                    try {
                        msg = JSON.parse(e.data);
                    } catch {
                        return;
                    }

                    fn(msg);
                });

            } else {

                dc.addEventListener(event, fn);
            }
        }
    };

    bind(adapter);

    dc.addEventListener('open', () => {

        responsePanel.hidden = true;
        $('invitePanel').hidden = true;
    });
}

async function init(mode, offer) {

    if (role) return;

    let pc;

    try {

        pc = new RTCPeerConnection({
            iceServers: []
        });

        peer = {

            pc,

            destroy() {
                responsePanel.hidden = true;
                pc.close();
            }
        };

        role = mode;

        color = mode === 'host' ? 'w' : 'b';
        orientation = color;

        $('lobby').hidden = true;
        $('exit').hidden = false;

        render();

        status('Preparando conexão direta…');

        pc.addEventListener(
            'connectionstatechange', () => {

                if (peer?.pc !== pc) return;

                if (pc.connectionState === 'failed') {

                    connectionFailure(
                        'Conexão direta falhou. Confira o Wi-Fi e gere novos códigos.'
                    );
                }
            }
        );

        if (mode === 'host') {

            attachChannel(
                pc.createDataChannel('xadrez', {
                    ordered: true
                })
            );

            await pc.setLocalDescription(
                await pc.createOffer()
            );

        } else {

            pc.addEventListener('datachannel', e => {

                if (e.channel.label === 'xadrez' && !conn) {
                    attachChannel(e.channel);
                } else {
                    e.channel.close();
                }
            });

            await pc.setRemoteDescription(offer);

            await pc.setLocalDescription(
                await pc.createAnswer()
            );
        }

        await waitICE(pc);

        if (peer?.pc !== pc) return;

        roomId = JSON.stringify(
            pc.localDescription.toJSON()
        );

        $('roomCode').textContent = roomId;
        $('invitePanel').hidden = false;

        $('copy').textContent = mode === 'host'
            ? 'Copiar convite'
            : 'Copiar resposta';

        responsePanel.hidden = mode !== 'host';

        status(
            mode === 'host'
            ? 'Envie o convite e cole a resposta recebida.'
            : 'Envie sua resposta ao primeiro jogador e aguarde.'
        );

    } catch (e) {

        if (pc && peer?.pc !== pc) return;

        connectionFailure(
            e.message || 'Não foi possível iniciar a conexão.'
        );
    }
}

$('create').onclick = () => init('host');

$('joinForm').onsubmit = e => {

    e.preventDefault();

    try {

        init(
            'guest',
            readCode($('room').value, 'offer')
        );

    } catch {

        status(
            'Convite inválido. Cole o código completo.',
            'error'
        );
    }
};

responsePanel.onsubmit = async e => {

    e.preventDefault();

    const pc = peer?.pc;

    if (
        role !== 'host' ||
        !pc ||
        pc.signalingState !== 'have-local-offer'
    ) return;

    try {

        await pc.setRemoteDescription(
            readCode($('answerCode').value, 'answer')
        );

        if (peer?.pc !== pc || ready) return;

        responsePanel.hidden = true;

        status('Resposta recebida. Conectando jogadores…');

        timeout = setTimeout(() => {

            if (peer?.pc === pc && !ready) {

                connectionFailure(
                    'Não foi possível estabelecer conexão direta.'
                );
            }

        }, 45000);

    } catch {

        status(
            'Resposta inválida ou incompatível.',
            'error'
        );
    }
};

$('copy').onclick = async () => {

    try {

        await navigator.clipboard.writeText(roomId);

        $('copy').textContent = 'Código copiado!';

    } catch {

        status(
            'Selecione e copie o código exibido no painel.'
        );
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

$('create').disabled = false;
$('join').disabled = false;

status('Pronto para uma partida por conexão direta.');

render();