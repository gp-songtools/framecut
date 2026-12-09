import sys
sys.path.insert(0,'/tmp/claude-0/-home-user/78cf4318-8da5-5f4b-875e-73112e56b780/scratchpad/p')
from ed import rep
Ed='editor.js'
rep(Ed,"  ...['Wipe', 'Slide', 'Swipe'].flatMap(family => Object.keys(motionDirections).map(direction => family + ' ' + direction)),\n  'Spin Clockwise', 'Spin Counterclockwise', 'Zoom In', 'Zoom Out', 'Whirl'","  ...['Sweep', 'Glide', 'Streak'].flatMap(family => Object.keys(motionDirections).map(direction => family + ' ' + direction)),\n  'Spin Clockwise', 'Spin Counterclockwise', 'Zoom Through', 'Zoom Back', 'Whirl Twist'")
rep(Ed,"const distortionPresets = ['RGB Glitch', 'RGB Split', 'Flicker'];","const distortionPresets = ['RGB Glitch', 'RGB Split Cut', 'Flicker Cut'];")
rep(Ed,"    if (family === 'Wipe') {\n      const width = x ?","    if (family === 'Sweep') {\n      const width = x ?")
rep(Ed,"    } else if (family === 'Slide') {\n      context.drawImage(context.canvas, travelX","    } else if (family === 'Glide') {\n      context.drawImage(context.canvas, travelX")
rep(Ed,"direction === 'In' ? .55 + .45 * p : 1.65","direction === 'Through' ? .55 + .45 * p : 1.65")
rep(Ed,"> .12) return 'Zoom In';","> .12) return 'Zoom Through';")
rep(Ed,"  } else if (type === 'RGB Split') {\n    context.globalAlpha = progress;","  } else if (type === 'RGB Split Cut') {\n    context.globalAlpha = progress;")
rep(Ed,"  } else if (type === 'Flicker') {\n    const pulse","  } else if (type === 'Flicker Cut') {\n    const pulse")
