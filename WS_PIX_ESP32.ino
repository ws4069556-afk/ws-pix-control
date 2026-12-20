/*
  WS PIX CONTROL - ESP32 DevKit V1
  ATENÇÃO: exemplo de integração por polling. NÃO ligue 12 V ao GPIO.
  A saída abaixo é apenas um sinal lógico para um módulo/interface isolada
  que deverá simular corretamente o moedeiro após medir o sinal original.
*/
#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

const char* WIFI_SSID = "SEU_WIFI";
const char* WIFI_PASS = "SUA_SENHA";
const char* SERVER = "https://SEU-DOMINIO-PUBLICO";
const char* DEVICE_ID = "chafariz-01";
const char* DEVICE_SECRET = "MESMA_CHAVE_DEVICE_SECRET_DO_SERVIDOR";
const int COIN_SIGNAL_PIN = 25; // GPIO -> interface isolada; nunca direto em 12 V
unsigned long lastPoll=0;
const unsigned long POLL_MS=5000;

void pulseCoin(int count,int pulseMs,int gapMs){
  for(int i=0;i<count;i++){
    digitalWrite(COIN_SIGNAL_PIN,HIGH);
    delay(pulseMs);
    digitalWrite(COIN_SIGNAL_PIN,LOW);
    if(i<count-1) delay(gapMs);
  }
}
void setup(){
  pinMode(COIN_SIGNAL_PIN,OUTPUT); digitalWrite(COIN_SIGNAL_PIN,LOW);
  Serial.begin(115200);
  WiFi.begin(WIFI_SSID,WIFI_PASS);
  while(WiFi.status()!=WL_CONNECTED){delay(500);Serial.print(".");}
  Serial.println("\nWi-Fi conectado");
}
void loop(){
  if(WiFi.status()!=WL_CONNECTED){WiFi.reconnect();delay(1000);return;}
  if(millis()-lastPoll<POLL_MS)return;
  lastPoll=millis();
  HTTPClient http;
  String url=String(SERVER)+"/api/device/next";
  http.begin(url);
  http.addHeader("X-Device-Id",DEVICE_ID);
  http.addHeader("X-Device-Secret",DEVICE_SECRET);
  int code=http.GET();
  if(code==200){
    DynamicJsonDocument doc(1024);
    if(!deserializeJson(doc,http.getString())){
      if(!doc["command"].isNull()){
        String id=doc["command"]["id"].as<String>();
        int count=doc["command"]["pulse_count"]|3;
        int pulse=doc["command"]["pulse_ms"]|100;
        int gap=doc["command"]["gap_ms"]|500;
        pulseCoin(count,pulse,gap);
        http.end();
        HTTPClient ack;
        ack.begin(String(SERVER)+"/api/device/ack");
        ack.addHeader("Content-Type","application/json");
        ack.addHeader("X-Device-Id",DEVICE_ID);
        ack.addHeader("X-Device-Secret",DEVICE_SECRET);
        String body="{\"command_id\":\""+id+"\"}";
        ack.POST(body); ack.end();
        return;
      }
    }
  }
  http.end();
}