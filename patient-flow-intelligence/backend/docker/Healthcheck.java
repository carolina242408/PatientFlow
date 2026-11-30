import java.net.URI;
import java.net.http.*;
import java.time.Duration;

public class Healthcheck {
    public static void main(String[] args) throws Exception {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        String port = System.getenv().getOrDefault("SERVER_PORT", "8443");
        String scheme = "true".equalsIgnoreCase(System.getenv("SERVER_SSL_ENABLED")) ? "https" : ("8443".equals(port) ? "https" : "http");
        String host = "localhost";
        var request = HttpRequest.newBuilder(URI.create(scheme + "://" + host + ":" + port + "/actuator/health"))
            .timeout(Duration.ofSeconds(3)).GET().build();
        if (client.send(request, HttpResponse.BodyHandlers.discarding()).statusCode() != 200) {
            System.exit(1);
        }
    }
}
