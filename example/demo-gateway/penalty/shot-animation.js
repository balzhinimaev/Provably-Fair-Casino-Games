const CONTACT = 0.49
const DURATION = 1060

// The ball and the keeper independently land on the same contact point.
export function createShotAnimation(pitch) {
  const standing = pitch.querySelector('.keeper')
  const diving = pitch.querySelector('.dive-rig')
  const sprite = pitch.querySelector('.dive-art img')
  const ball = pitch.querySelector('.shot-ball')
  const heldBall = pitch.querySelector('.held-ball')
  const impact = pitch.querySelector('.impact')
  const goal = pitch.querySelector('.goal')
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const animations = []

  function reset() {
    for (const animation of animations.splice(0)) animation.cancel()
    pitch.classList.remove('is-shot')
  }

  function play(shotSide, keeperSide) {
    reset()
    const simple = !sprite?.naturalWidth || !standing.animate
    if (simple) {
      void pitch.offsetWidth
      pitch.dataset.ball = shotSide
      pitch.dataset.keeper = keeperSide
      pitch.classList.add('is-shot')
      return reducedMotion.matches ? 40 : 670
    }

    const caught = shotSide === keeperSide
    const direction = keeperSide === 'right' ? 1 : -1
    const shotDirection = shotSide === 'right' ? 1 : -1
    const width = pitch.clientWidth
    const height = pitch.clientHeight
    const diveWidth = diving.offsetWidth
    const diveHeight = diving.offsetHeight
    const gloves = getComputedStyle(diving)
    const gloveRatio = parseFloat(gloves.getPropertyValue('--glove-x')) / 100
    const gloveX = diveWidth * (direction > 0 ? gloveRatio : 1 - gloveRatio)
    const gloveY = diveHeight * parseFloat(gloves.getPropertyValue('--glove-y')) / 100
    const ballStartY = height * 0.89 - ball.offsetHeight / 2
    const caughtBallScale = heldBall.offsetWidth / ball.offsetWidth
    const ballEndX = width * (0.5 + shotDirection * 0.255)
    const ballEndY = height * 0.44
    const handEndX = width * (0.5 + direction * 0.255)
    const startX = width * (0.5 + direction * 0.12)
    const duration = reducedMotion.matches ? 1 : DURATION

    diving.dataset.side = keeperSide
    diving.style.transformOrigin = `${gloveX}px ${gloveY}px`
    impact.style.left = `${ballEndX}px`
    impact.style.top = `${ballEndY}px`

    const pose = (x, y, tilt) => `translate(${x - gloveX}px, ${y - gloveY}px) rotate(${direction * tilt}deg)`
    const flight = (x, y, scale, turn) => `translate(${x - width / 2}px, ${y - ballStartY}px) scale(${scale}) rotate(${shotDirection * turn}deg)`
    const animate = (element, frames) => {
      const animation = element.animate(frames, { duration, fill: 'both' })
      if (reducedMotion.matches) animation.finish()
      animations.push(animation)
    }

    animate(standing, [
      { offset: 0, opacity: 1, transform: 'translateX(-50%)', easing: 'ease-in-out' },
      { offset: 0.13, opacity: 1, transform: `translateX(calc(-50% - ${direction * 9}px)) scale(1.04,.9)`, easing: 'ease-in' },
      { offset: 0.25, opacity: 0, transform: `translateX(calc(-50% + ${direction * 20}px)) scale(.98,1.03)` },
      { offset: 1, opacity: 0, transform: 'translateX(-50%)' },
    ])
    animate(diving, [
      { offset: 0, opacity: 0, transform: pose(startX, height * 0.55, -17) },
      { offset: 0.15, opacity: 0, transform: pose(startX, height * 0.55, -17), easing: 'ease-out' },
      { offset: 0.25, opacity: 1, transform: pose(width * (0.5 + direction * 0.16), height * 0.46, -11), easing: 'cubic-bezier(.17,.7,.31,1)' },
      { offset: CONTACT, opacity: 1, transform: pose(handEndX, ballEndY, -2), easing: 'ease-in' },
      { offset: 0.78, opacity: 1, transform: pose(width * (0.5 + direction * 0.292), height * 0.73, caught ? 19 : 24), easing: 'ease-out' },
      { offset: 0.89, opacity: 1, transform: pose(width * (0.5 + direction * 0.30), height * 0.68, 11), easing: 'ease-in-out' },
      { offset: 1, opacity: 1, transform: pose(width * (0.5 + direction * 0.306), height * 0.71, 15) },
    ])
    animate(ball, [
      { offset: 0, opacity: 1, transform: 'none' },
      { offset: 0.09, opacity: 1, transform: 'none', easing: 'cubic-bezier(.18,.75,.36,1)' },
      { offset: CONTACT - 0.001, opacity: 1, transform: flight(ballEndX, ballEndY, caughtBallScale, 185) },
      { offset: CONTACT, opacity: caught ? 0 : 1, transform: flight(ballEndX, ballEndY, caughtBallScale, 185), easing: 'ease-out' },
      { offset: 1, opacity: caught ? 0 : 1, transform: flight(ballEndX + shotDirection * 11, ballEndY + height * 0.12, 0.44, 235) },
    ])

    if (caught) {
      animate(heldBall, [
        { offset: 0, opacity: 0 },
        { offset: CONTACT - 0.001, opacity: 0 },
        { offset: CONTACT, opacity: 1 },
        { offset: 1, opacity: 1 },
      ])
      animate(impact, [
        { offset: 0, opacity: 0, transform: 'translate(-50%,-50%) scale(.45)' },
        { offset: CONTACT, opacity: 0.65, transform: 'translate(-50%,-50%) scale(.45)', easing: 'ease-out' },
        { offset: 0.74, opacity: 0, transform: 'translate(-50%,-50%) scale(1.55)' },
        { offset: 1, opacity: 0, transform: 'translate(-50%,-50%) scale(1.55)' },
      ])
    } else {
      animate(goal, [
        { offset: 0, transform: 'none' },
        { offset: CONTACT, transform: 'none', easing: 'ease-out' },
        { offset: 0.61, transform: `translateX(${shotDirection * 4}px) scale(1.015,1.025)`, easing: 'ease-in-out' },
        { offset: 0.8, transform: `translateX(${shotDirection * -2}px) scale(.995,.998)`, easing: 'ease-out' },
        { offset: 1, transform: 'none' },
      ])
    }
    return reducedMotion.matches ? 40 : duration + 20
  }

  return { play, reset }
}
