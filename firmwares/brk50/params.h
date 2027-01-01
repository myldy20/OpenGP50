/* BRK50. Fixed order doubles as MIDI CC20.. and is checked by the host tests.
 * Kill dry and output level belong to the stage wiring, never to a patch. */
#define BRK_SOUND (GP5_P_DSP | GP5_P_PRESET)
#define GP5_PARAMS(P, C) \
    C(ON,    "Active","Stage",2,"Bypass|On",0, GP5_P_DSP) \
    C(HOLD,  "Hold",  "Stage",2,"Free|Hold",0, GP5_P_DSP) \
    C(ROUTE, "Output","Stage",2,"Main|Wet",0, GP5_P_DSP | GP5_P_SAVE) \
    C(AMP,   "Amp",   "Amp",8,"Off|Delux|Twin|Chime|JC|UK800|Cali|Brown",2, BRK_SOUND) \
    P(GAIN,  "Gain",  "Amp",0,100,43,GP5_U_PERCENT,BRK_SOUND) \
    C(CAB,   "Cab",   "Amp",3,"Off|Open|Stack",1,BRK_SOUND) \
    P(BASS,  "Bass",  "Tone",0,100,45,GP5_U_PERCENT,BRK_SOUND) \
    P(MID,   "Mid",   "Tone",0,100,52,GP5_U_PERCENT,BRK_SOUND) \
    P(HIGH,  "Treble","Tone",0,100,58,GP5_U_PERCENT,BRK_SOUND) \
    C(FX,    "Mode",  "Slice",5,"Off|Echo|Break|Rev|Half",0,BRK_SOUND) \
    P(BPM,   "BPM",   "Slice",60,240,120,GP5_U_NONE,BRK_SOUND) \
    P(MIX,   "Mix",   "Slice",0,100,42,GP5_U_PERCENT,BRK_SOUND) \
    P(ROOM,  "Room",  "Space",0,100,19,GP5_U_PERCENT,BRK_SOUND) \
    P(DECAY, "Decay", "Space",0,100,48,GP5_U_PERCENT,BRK_SOUND) \
    P(REGEN, "Repeat","Space",0,85,38,GP5_U_PERCENT,BRK_SOUND) \
    P(LEVEL, "Level", "Stage",0,100,65,GP5_U_PERCENT,GP5_P_DSP | GP5_P_SAVE) \
    P(SENS,  "Sense", "Trigger",0,100,64,GP5_U_PERCENT,BRK_SOUND) \
    C(EXP,   "EXP",   "Stage",3,"Off|Mix|Room",0,GP5_P_SAVE) \
    P(BRITE, "Edge",  "Amp",0,100,24,GP5_U_PERCENT,BRK_SOUND) \
    P(MASTER,"Master","Amp",0,100,54,GP5_U_PERCENT,BRK_SOUND) \
    C(GRID, "Grid",   "Trigger",3,"1/8|1/16|1/32",1,BRK_SOUND) \
    P(SLOT,  "Slot",  "Stage",0,3,0,GP5_U_NONE,GP5_P_SAVE | GP5_P_HIDDEN | GP5_P_READONLY)
