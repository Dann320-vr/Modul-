export const ANDROID_KOTLIN_REMOTE_TEMPLATE = `// CabDeck Android Remote (Jetpack Compose + OkHttp WebSocket)
// Matches your Phone Remote wireframe:
// [Song Title] -> [Song List] -> [Keyboard] -> [2- BPM-] [1- Prev] [Play/Stop] [1+ Next] [2+ BPM+]
//
// Add dependency in app/build.gradle.kts:
// implementation("com.squareup.okhttp3:okhttp:4.12.0")

package com.cabdeck.remote

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import okhttp3.*
import org.json.JSONObject

data class SongSummary(val id: String, val name: String, val bpm: Int)

class MainActivity : ComponentActivity() {
    private val client = OkHttpClient()
    private var ws: WebSocket? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            CabDeckRemoteScreen()
        }
    }

    @Composable
    fun CabDeckRemoteScreen() {
        var wsUrl by remember { mutableStateOf("ws://192.168.1.100:3840/ws/remote") }
        var pin by remember { mutableStateOf("") }
        var connected by remember { mutableStateOf(false) }
        var songTitle by remember { mutableStateOf("No MIDI Loaded") }
        var selectedSongId by remember { mutableStateOf<String?>(null) }
        var songs by remember { mutableStateOf<List<SongSummary>>(emptyList()) }
        var isPlaying by remember { mutableStateOf(false) }
        var bpm by remember { mutableIntStateOf(120) }
        var baseNote by remember { mutableIntStateOf(48) }
        var showKeyboard by remember { mutableStateOf(false) }

        fun sendCommand(action: String, extras: Map<String, Any> = emptyMap()) {
            val json = JSONObject().apply {
                put("type", "command")
                put("action", action)
                extras.forEach { (k, v) -> put(k, v) }
            }
            ws?.send(json.toString())
        }

        fun connect() {
            ws?.close(1000, null)
            val req = Request.Builder().url(wsUrl.trim()).build()
            ws = client.newWebSocket(req, object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    webSocket.send(JSONObject().apply {
                        put("type", "auth")
                        put("pin", pin.trim())
                    }.toString())
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    val msg = JSONObject(text)
                    val stateObj = when (msg.optString("type")) {
                        "welcome" -> { connected = true; msg.optJSONObject("state") }
                        "state" -> msg.optJSONObject("payload")
                        else -> null
                    } ?: return

                    songTitle = stateObj.optString("songName", "No MIDI Loaded")
                    selectedSongId = stateObj.optString("selectedSongId", "").ifEmpty { null }
                    isPlaying = stateObj.optBoolean("isPlaying", false)
                    bpm = stateObj.optInt("bpm", 120)
                    baseNote = stateObj.optInt("baseNote", 48)
                    val arr = stateObj.optJSONArray("songs")
                    if (arr != null) {
                        val list = mutableListOf<SongSummary>()
                        for (i in 0 until arr.length()) {
                            val item = arr.getJSONObject(i)
                            list.add(SongSummary(item.getString("id"), item.getString("name"), item.getInt("bpm")))
                        }
                        songs = list
                    }
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    connected = false
                }
            })
        }

        fun stepSong(delta: Int) {
            if (songs.isEmpty()) return
            val idx = songs.indexOfFirst { it.id == selectedSongId }
            val nextIdx = if (idx == -1) 0 else (idx + delta + songs.size) % songs.size
            sendCommand("selectSong", mapOf("songId" to songs[nextIdx].id))
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(Color(0xFF0E1013))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (!connected) {
                OutlinedTextField(value = wsUrl, onValueChange = { wsUrl = it }, label = { Text("PC WebSocket URL") }, modifier = Modifier.fillMaxWidth())
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = pin, onValueChange = { pin = it }, label = { Text("PIN") }, modifier = Modifier.weight(1f))
                    Button(onClick = { connect() }, modifier = Modifier.align(Alignment.CenterVertically)) { Text("Connect") }
                }
            }

            // 1. Song Title Box
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFF16191E), RoundedCornerShape(14.dp))
                    .border(1.dp, Color(0x14FFFFFF), RoundedCornerShape(14.dp))
                    .padding(16.dp)
            ) {
                Text(songTitle, color = Color(0xFFF4F5F7), fontSize = 20.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("\${bpm} BPM · \${if (isPlaying) "Playing" else "Ready"}", color = Color(0xFF9CA3AF), fontSize = 13.sp)
            }

            // 2. Song List Box (Select Song)
            LazyColumn(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .background(Color(0xFF16191E), RoundedCornerShape(14.dp))
                    .border(1.dp, Color(0x14FFFFFF), RoundedCornerShape(14.dp))
                    .padding(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                items(songs, key = { it.id }) { song ->
                    val active = song.id == selectedSongId
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (active) Color(0x26F59E0B) else Color.Transparent)
                            .clickable { sendCommand("selectSong", mapOf("songId" to song.id)) }
                            .padding(14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(song.name, color = if (active) Color(0xFFFCD34D) else Color(0xFFF4F5F7), fontWeight = FontWeight.Medium)
                        Text("\${song.bpm} BPM", color = Color(0xFF9CA3AF), fontSize = 12.sp)
                    }
                }
            }

            // 3. Keyboard Button + Expandable Key Strip
            Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                OutlinedButton(onClick = { showKeyboard = !showKeyboard }) {
                    Text(if (showKeyboard) "Hide Keyboard" else "Keyboard")
                }
            }
            if (showKeyboard) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (offset in 0..7) {
                        val note = baseNote + offset
                        Button(
                            onClick = { sendCommand("triggerKey", mapOf("note" to note, "durationMs" to 320)) },
                            modifier = Modifier.weight(1f).height(52.dp),
                            contentPadding = PaddingValues(0.dp)
                        ) { Text("\${offset + 1}", fontSize = 12.sp) }
                    }
                }
            }

            // 4. Bottom 5 Circular Controls: 2-(BPM-), 1-(Prev), Play/Stop, 1+(Next), 2+(BPM+)
            Row(
                modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Button(onClick = { sendCommand("setBpm", mapOf("bpm" to (bpm - 1).coerceIn(30, 320))) }, shape = CircleShape, modifier = Modifier.size(56.dp), contentPadding = PaddingValues(0.dp)) { Text("BPM-") }
                OutlinedButton(onClick = { stepSong(-1) }, shape = CircleShape, modifier = Modifier.size(46.dp), contentPadding = PaddingValues(0.dp)) { Text("<") }
                Button(
                    onClick = { sendCommand("playStop") },
                    shape = CircleShape,
                    colors = ButtonDefaults.buttonColors(containerColor = if (isPlaying) Color(0xFFEF4444) else Color(0xFFF59E0B)),
                    modifier = Modifier.size(76.dp),
                    contentPadding = PaddingValues(0.dp)
                ) { Text(if (isPlaying) "STOP" else "PLAY", color = Color(0xFF0E1013), fontWeight = FontWeight.Bold) }
                OutlinedButton(onClick = { stepSong(1) }, shape = CircleShape, modifier = Modifier.size(46.dp), contentPadding = PaddingValues(0.dp)) { Text(">") }
                Button(onClick = { sendCommand("setBpm", mapOf("bpm" to (bpm + 1).coerceIn(30, 320))) }, shape = CircleShape, modifier = Modifier.size(56.dp), contentPadding = PaddingValues(0.dp)) { Text("BPM+") }
            }
        }
    }
}
`;
