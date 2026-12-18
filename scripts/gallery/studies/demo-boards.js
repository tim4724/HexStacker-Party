'use strict';
(() => {
  const $ = sel => document.querySelector(sel);
  const scene = $('section'), canvas = $('canvas'), ctx = canvas.getContext('2d');
  const controls = [...document.querySelectorAll('nav button')];
  const { COLS, VISIBLE_ROWS, BUFFER_ROWS, TOTAL_ROWS, LOGIC_TICK_MS, MAX_FRAME_DELTA_MS } = GameConstants;
  const layouts = {
    tilt: [[1128,326,47,7]],
    close: [[1105,256,73,-10]],
    straight: [[1132,365,40,0]],
    duel: [[900,389,32,-3],[1232,336,32,3]]
  };
  layouts.welcome = layouts.straight;
  let layout, demos, last = 0, frame;
  let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  setLocale('en');

  // Starting stack, bottom first. Ten placements restore these exact cells.
  const columns = ['322533','324543','16044','61164','601','4335','03255','212653','211633'];
  // Piece, target column, clockwise rotations, drop input. The board owns all
  // positions, gravity, kicks, lock delays, clear detection and collapse.
  const moves = [
    ['T3',4,0,'gravity'], ['I3',6,-1,'hard'], ['d',2,3,'soft'], ['b',7,0,'soft'], ['d',1,0,'hard'],
    ['b',4,1,'soft'], ['d',6,2,'soft'], ['o',2,0,'hard'], ['T3',8,1,'soft'], ['T3',0,0,'soft']
  ];
  const levels = {normal:1, pillow:6, neonFlat:11};

  // The borderless studies keep their fading grid behind the game renderer.
  class FadingBoard extends BoardRenderer {
    _buildBoardBgCache() {
      const bg = super._buildBoardBgCache();
      if(this._styleTier === STYLE_TIERS.NEON_FLAT) return bg;
      const brush = bg.getContext('2d');
      brush.save();
      brush.fillStyle = THEME.color.bg.primary;
      brush.fillRect(-this.pad,-this.pad,bg.cssW+1,bg.cssH+1);
      brush.fillStyle = THEME.color.bg.card;
      for(let r=0;r<VISIBLE_ROWS;r++) {
        brush.globalAlpha = .05+.9*Math.min(1,r/7);
        for(let c=0;c<COLS;c++) {
          const pos = this._hexCenterLocal(c,r);
          hexPathRounded(brush,pos.x,pos.y,this._sCell,this._sCell*.31);
          brush.fill();
        }
      }
      brush.restore();
      return bg;
    }
  }

  class Demo {
    constructor([x,y,h,angle], index) {
      this.x = x;
      this.y = y;
      this.angle = angle*Math.PI/180;
      const cell = h/GameConstants.computeHexGeometry(COLS,VISIBLE_ROWS,1).hexH;
      const Renderer = layout==='tilt'||layout==='close' ? FadingBoard : BoardRenderer;
      this.renderer = new Renderer(ctx,0,0,cell,index);
      this.effects = new Animations(ctx);
      this.clock = 0;
      this.move = 0;
      this.turns = 0;
      this.inputAfter = 0;
      const board = this.board = new PlayerBoardModule.PlayerBoard('demo',7,levels[$('#style').value]);
      columns.forEach((column,c)=>{
        [...column].forEach((value,i)=>board.grid[TOTAL_ROWS-1-i][c]=Number(value));
      });
      let next = 0;
      board.nextPieces.length = 0;
      board.randomizer.next = () => moves[next++ % moves.length][0];
      board.spawnPiece();
      // Start mid-fall, with the second board one placement ahead.
      if(index) {
        board.hardDrop();
        this.move++;
        while(board.clearingCells)board.tick(LOGIC_TICK_MS);
      }
      const firstRow = index ? 1 : 3;
      while(board.currentPiece.anchorRow < BUFFER_ROWS+firstRow)board.tick(LOGIC_TICK_MS);
    }

    input() {
      const b = this.board, piece = b.currentPiece;
      if(!piece || piece.anchorRow < BUFFER_ROWS+1 || this.clock < this.inputAfter)return;
      const [,target,turns,drop] = moves[this.move];
      if(this.turns < Math.abs(turns)) {
        if(turns<0)b.rotateCCW();
        else b.rotateCW();
        this.turns++;
      } else if(piece.anchorCol!==target) {
        if(piece.anchorCol<target)b.moveRight();
        else b.moveLeft();
      } else {
        if(drop==='gravity' || piece.anchorRow < BUFFER_ROWS+5)return;
        if(drop==='hard')return b.hardDrop();
        b.softDropStart(5); // moderate swipe, refreshed like TouchInput
        this.inputAfter = this.clock+100;
        return;
      }
      this.inputAfter = this.clock+145;
    }

    advance(dt) {
      this.clock += dt;
      const result = this.input() || this.board.tick(dt);
      if(!result)return;
      this.board.softDropEnd();
      this.move = (this.move+1)%moves.length;
      this.turns = 0;
      if(!this.move)this.board.lines = 0; // keep the selected tier across loops
      this.lockEffects(result);
    }

    lockEffects(result) {
      const effects = this.effects;
      const first = effects.active.length;
      effects.addHexLockFlash(this.renderer,result.lockedBlocks,TILE_COLORS[result.lockedTypeId]);
      if(result.linesCleared)effects.addHexCellClear(this.renderer,result.clearCells,result.linesCleared);
      // The gallery can be paused independently of the browser clock.
      for(let i=first;i<effects.active.length;i++)effects.active[i].startTime=this.clock;
    }

    drawBoard(){
      this.renderer.render(this.board.getState(),this.clock+1);
    }

    draw() {
      const br = this.renderer;
      ctx.save();
      ctx.translate(this.x,this.y);
      ctx.rotate(this.angle);
      ctx.translate(-br.boardWidth/2,-br.boardHeight/2);
      this.drawBoard();
      this.effects.update(this.clock);
      this.effects.render(this.clock);
      ctx.restore();
    }
  }

  // Keep the board at rest until New game. Only the piece and its guide
  // breathe, so the gameplay hints and near-clear pulses stay out of the menu.
  class Welcome extends Demo {
    advance(dt) {
      this.clock += dt;
      if(this.dropAt == null)return;
      if(this.lockAt == null) {
        const piece = this.board.currentPiece;
        const landing = this.board.getState().ghost.anchorRow + BUFFER_ROWS;
        while(this.nextStep <= this.clock && piece.anchorRow < landing) {
          this.board.tick(LOGIC_TICK_MS);
          this.nextStep += LOGIC_TICK_MS;
        }
        if(piece.anchorRow < landing)return;
        this.lockAt = this.clock;
        this.lockEffects(this.board.hardDrop());
      } else {
        if(this.board.clearingCells)this.board.tick(dt);
        if(this.clock-this.lockAt >= GameConstants.LINE_CLEAR_DELAY_MS+75)showLobby();
      }
    }

    start() {
      if(this.dropAt != null)return;
      this.dropAt = this.clock;
      this.nextStep = this.clock + LOGIC_TICK_MS;
      $('article').inert = true;
      $('header').inert = true;
      if(reducedMotion.matches) {
        this.board.hardDrop();
        this.board.tick(GameConstants.LINE_CLEAR_DELAY_MS);
        showLobby();
        return;
      }
      this.board.softDropStart();
      motion(true);
    }

    drawBoard() {
      const state = this.board.getState();
      const br = this.renderer;
      br.renderBase(state);
      if(this.lockAt != null || !state.currentPiece)return;
      const phase = this.clock*Math.PI*2/3400;
      const idle = this.dropAt == null && !reducedMotion.matches;
      const color = TILE_COLORS[state.currentPiece.typeId];
      const draw = (blocks,tier,dy)=>{
        const stamp = getHexStamp(tier,color,br._stampHeight);
        for(const [col,row] of blocks) {
          const pos = br._hexCenter(col,row);
          ctx.drawImage(stamp,pos.x-stamp.cssW/2,pos.y-stamp.cssH/2+dy,stamp.cssW,stamp.cssH);
        }
      };
      ctx.globalAlpha = idle ? .75+.24*Math.cos(phase) : .85;
      draw(state.ghost.blocks,'ghost',0);
      ctx.globalAlpha = 1;
      draw(state.currentPiece.blocks,br._styleTier,idle ? Math.sin(phase)*br.hexH*.12 : 0);
    }
  }

  function showLobby() {
    motion(false);
    $('header').inert = false;
    document.body.classList.add('show-lobby');
    $('.lobby').setAttribute('aria-hidden','false');
    $('#back').focus();
  }

  function paint() {
    ctx.clearRect(0,0,1440,810);
    for(const demo of demos)demo.draw();
  }
  function fit() {
    const main=$('main');
    const scale=Math.min(main.clientWidth/1440,main.clientHeight/810);
    scene.style.setProperty('--fit',scale);
    const dpr=Math.min(2,Math.max(1,scale*devicePixelRatio));
    canvas.width=Math.round(1440*dpr);
    canvas.height=Math.round(810*dpr);
    ctx.setTransform(canvas.width/1440,0,0,canvas.height/810,0,0);
    paint();
  }
  function tick(now) {
    if(last)for(const demo of demos)demo.advance(Math.min(MAX_FRAME_DELTA_MS,now-last));
    last=now;
    paint();
    if(playing)frame=requestAnimationFrame(tick);
  }
  function motion(on) {
    playing=on;
    cancelAnimationFrame(frame);
    $('#motion').textContent=on?'Pause':'Play';
    last=0;
    if(on)frame=requestAnimationFrame(tick);
  }
  function choose(name){
    layout=name;
    scene.className=name==='welcome'?'straight':name;
    $('.new').disabled=name!=='welcome';
    for(const el of controls)el.setAttribute('aria-pressed',el.dataset.layout===name);
    const Board=name==='welcome'?Welcome:Demo;
    demos=layouts[name].map((config,index)=>new Board(config,index));
    last=0;
    paint();
  }
  controls.forEach(el=>el.onclick=()=>choose(el.dataset.layout));
  $('#style').onchange=()=>choose(layout);
  $('#motion').onclick=()=>motion(!playing);
  $('#reset').onclick=()=>choose(layout);
  $('.new').onclick=()=>demos[0].start();
  function backToWelcome(){
    document.body.classList.remove('show-lobby');
    $('.lobby').setAttribute('aria-hidden','true');
    $('article').inert=false;
    choose('welcome');
    motion(!reducedMotion.matches);
    $('.new').focus({preventScroll:true});
  }
  $('#back').onclick=backToWelcome;
  const modal=$('dialog');
  let resume;
  $('.trailer').onclick=()=>{
    resume=playing;
    motion(false);
    modal.showModal();
    $('video').play().catch(()=>{});
  };
  $('dialog button').onclick=()=>modal.close();
  modal.onclose=()=>{$('video').pause();motion(resume)};
  document.onkeydown=e=>{
    if(modal.open || e.target.matches('select'))return;
    if(document.body.classList.contains('show-lobby')){
      if(e.key==='Escape')backToWelcome();
      return;
    }
    if($('header').inert)return;
    if(['ArrowRight','ArrowLeft'].includes(e.key)){
      const i=controls.findIndex(el=>el.dataset.layout===layout);
      choose(controls[(i+(e.key==='ArrowRight'?1:-1)+controls.length)%controls.length].dataset.layout);
      e.preventDefault();
    }
    if(e.code==='Space'&&!e.target.matches('button')){motion(!playing);e.preventDefault()}
  };
  $('#style').value='normal';
  choose('welcome');
  new ResizeObserver(fit).observe($('main'));
  motion(playing);
})();
