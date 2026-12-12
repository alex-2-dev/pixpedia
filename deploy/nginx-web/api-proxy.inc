# Relais de l'API (inclus par les deux serveurs de nginx.web.conf) : /api/x → api:3014/x.
# CF-Connecting-IP et X-Real-IP passent tels quels.
# Photo de profil importée (lot 5) : 5 Mo d'image, en base64 dans du JSON.
client_max_body_size 8m;
# Bandeau Hall of Fame en direct (SSE) : pas de tampon, et le nginx de l'hôte doit le savoir aussi.
proxy_pass_header X-Accel-Buffering;
# Adresse de l'API relue auprès du DNS de Docker (10 s) : un redémarrage de l'API ne
# laisse plus Nginx sur l'ancienne adresse (502 du 19/10). Variable = résolution à la volée,
# donc le préfixe est retiré par rewrite (la requête garde ses paramètres).
set $api_upstream http://api:3014;
rewrite ^/api/(.*)$ /$1 break;
proxy_pass $api_upstream;
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto https;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection $connection_upgrade;
proxy_read_timeout 120s;
